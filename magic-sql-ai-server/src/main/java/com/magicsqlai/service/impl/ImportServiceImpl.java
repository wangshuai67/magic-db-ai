package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.BatchImportDTO;
import com.magicsqlai.dto.DataGripImportDTO;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.vo.ImportResultVO;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.ImportService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@Service
@RequiredArgsConstructor
public class ImportServiceImpl implements ImportService {

    private static final Pattern DATAGRIP_IP_PORT = Pattern.compile("jdbc:[^:]+:(?:[^:]+:)?@//?(?<host>[^:/?#]+):(?<port>\\d+).*", Pattern.CASE_INSENSITIVE);
    private static final Pattern JDBC_HOST_PORT = Pattern.compile("jdbc:[^:]+://(?<host>[^:/?#]+):(?<port>\\d+).*", Pattern.CASE_INSENSITIVE);
    private static final byte[] DBEAVER_LOCAL_KEY = new byte[]{-70, -69, 74, -97, 119, 74, -72, 83, -55, 108, 45, 101, 61, -2, 84, 74};

    private final DataSourceService dataSourceService;
    private final ObjectMapper objectMapper;

    @Override
    public ImportResultVO importNavicat(MultipartFile file) {
        List<DataSourceDTO> candidates = new ArrayList<>();
        if (file == null || file.isEmpty()) {
            return buildResult(candidates, List.of("上传文件为空"));
        }
        String filename = file.getOriginalFilename() == null ? "" : file.getOriginalFilename().toLowerCase(Locale.ROOT);
        if (!filename.endsWith(".ncx")) {
            return buildResult(candidates, List.of("仅支持 .ncx 文件"));
        }
        List<String> parseErrors = new ArrayList<>();
        try {
            Document doc = parseXml(file.getBytes());
            Element root = doc.getDocumentElement();
            String ver = root.getAttribute("Ver");
            NavicatCipher cipher = navicatCipherByVersion(ver);

            NodeList list = root.getElementsByTagName("Connection");
            for (int i = 0; i < list.getLength(); i++) {
                Node node = list.item(i);
                if (!(node instanceof Element conn)) {
                    continue;
                }
                String connType = attr(conn, "ConnType");
                String dbType = mapExternalDbType(connType);
                if (dbType == null) {
                    parseErrors.add("跳过不支持类型: " + connType + "（连接: " + attr(conn, "ConnectionName") + "）");
                    continue;
                }
                DataSourceDTO dto = new DataSourceDTO();
                dto.setName(nonBlank(attr(conn, "ConnectionName"), "导入-" + (i + 1)));
                dto.setDbType(dbType);
                String host = attr(conn, "Host");
                Integer port = parseInt(attr(conn, "Port"));
                // Navicat SQL Server host may be "host,port" format
                if ("SQLSERVER".equalsIgnoreCase(connType) && host != null && host.contains(",")) {
                    String[] parts = host.split(",");
                    host = parts[0].trim();
                    if (parts.length > 1) {
                        try {
                            port = Integer.parseInt(parts[1].trim());
                        } catch (NumberFormatException ignored) {}
                    }
                }
                dto.setHost(host);
                dto.setPort(port);
                dto.setDatabaseName(defaultDatabaseName(dbType, attr(conn, "DatabaseFile"), attr(conn, "Database")));
                dto.setUsername(attr(conn, "UserName"));
                dto.setPassword(decryptNavicatPassword(cipher, attr(conn, "Password")));
                dto.setUrl(attr(conn, "CustomUrl"));
                applyNavicatSsh(dto, cipher, conn);
                candidates.add(dto);
            }
        } catch (Exception e) {
            parseErrors.add("解析 Navicat 文件失败: " + e.getMessage());
        }
        return buildResult(candidates, parseErrors);
    }

    @Override
    public ImportResultVO importDBeaver(MultipartFile file) {
        List<DataSourceDTO> candidates = new ArrayList<>();
        if (file == null || file.isEmpty()) {
            return buildResult(candidates, List.of("上传文件为空"));
        }
        String filename = file.getOriginalFilename() == null ? "" : file.getOriginalFilename().toLowerCase(Locale.ROOT);
        if (!filename.endsWith(".dbp")) {
            return buildResult(candidates, List.of("仅支持 .dbp 文件"));
        }
        List<String> parseErrors = new ArrayList<>();
        try {
            Map<String, byte[]> zipEntries = readZipEntries(file.getBytes());
            for (Map.Entry<String, byte[]> entry : zipEntries.entrySet()) {
                String path = entry.getKey();
                if (!path.endsWith(".dbeaver/data-sources.json")) {
                    continue;
                }
                String credPath = path.replace("data-sources.json", "credentials-config.json");
                JsonNode dsJson = objectMapper.readTree(entry.getValue());
                JsonNode credJson = parseDBeaverCredentials(zipEntries.get(credPath));

                JsonNode connections = dsJson.path("connections");
                if (!connections.isObject()) {
                    continue;
                }
                connections.fields().forEachRemaining(connEntry -> {
                    String key = connEntry.getKey();
                    JsonNode c = connEntry.getValue();
                    String provider = c.path("provider").asText("");
                    String driverId = c.path("driver").asText("");
                    if ("generic".equalsIgnoreCase(provider)) {
                        provider = c.path("drivers").path("generic").path(driverId).path("name").asText(provider);
                    }
                    String dbType = mapExternalDbType(provider);
                    if (dbType == null) {
                        parseErrors.add("跳过不支持类型: " + provider + "（连接: " + c.path("name").asText(key) + "）");
                        return;
                    }

                    JsonNode cfg = c.path("configuration");
                    DataSourceDTO dto = new DataSourceDTO();
                    dto.setName(nonBlank(c.path("name").asText(""), key));
                    dto.setDbType(dbType);
                    dto.setHost(cfg.path("host").asText(""));
                    dto.setPort(cfg.path("port").isMissingNode() ? null : cfg.path("port").asInt());
                    dto.setDatabaseName(defaultDatabaseName(dbType, "", extractDbFromJdbc(cfg.path("url").asText(""))));
                    dto.setUrl(cfg.path("url").asText(""));

                    JsonNode cred = credJson.path(key).path("#connection");
                    dto.setUsername(cred.path("user").asText(""));
                    dto.setPassword(cred.path("password").asText(""));
                    candidates.add(dto);
                });
            }
        } catch (Exception e) {
            parseErrors.add("解析 DBeaver 文件失败: " + e.getMessage());
        }
        return buildResult(candidates, parseErrors);
    }

    @Override
    public ImportResultVO importDataGrip(DataGripImportDTO dto) {
        List<DataSourceDTO> candidates = new ArrayList<>();
        String text = dto == null ? "" : nonBlank(dto.getText(), "");
        if (!text.startsWith("#DataSourceSettings#")) {
            return buildResult(candidates, List.of("DataGrip 文本格式不正确：缺少 #DataSourceSettings# 头"));
        }
        List<String> parseErrors = new ArrayList<>();
        String[] lines = text.split("\\r?\\n");
        for (int i = 0; i < lines.length; i++) {
            if (!"#BEGIN#".equals(lines[i]) || i + 1 >= lines.length) {
                continue;
            }
            String xml = lines[i + 1];
            if (!xml.startsWith("<?xml")) {
                xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" + xml;
            }
            try {
                Document doc = parseXml(xml.getBytes(StandardCharsets.UTF_8));
                Element root = doc.getDocumentElement();
                String name = root.getAttribute("name");
                String dbms = getTagText(root, "database-info", "dbms");
                String jdbcUrl = getTagText(root, "jdbc-url", null);
                String user = getTagText(root, "user-name", null);
                String driver = getTagText(root, "jdbc-driver", null);
                String dbType = mapExternalDbType(dbms);
                if (dbType == null) {
                    parseErrors.add("跳过不支持类型: " + dbms + "（连接: " + name + "）");
                    continue;
                }
                DataSourceDTO item = new DataSourceDTO();
                item.setName(nonBlank(name, "DataGrip-" + (candidates.size() + 1)));
                item.setDbType(dbType);
                item.setUrl(jdbcUrl);
                item.setDriverClass(driver);
                item.setUsername(user);
                fillHostAndPortFromJdbc(item, jdbcUrl);
                item.setDatabaseName(defaultDatabaseName(dbType, "", extractDbFromJdbc(jdbcUrl)));
                candidates.add(item);
            } catch (Exception e) {
                parseErrors.add("解析 DataGrip 条目失败: " + e.getMessage());
            }
        }
        return buildResult(candidates, parseErrors);
    }

    @Override
    public ImportResultVO importBatch(BatchImportDTO dto) {
        List<DataSourceDTO> candidates = dto == null || dto.getConnections() == null
                ? List.of()
                : dto.getConnections();
        return buildResult(candidates, List.of());
    }

    private ImportResultVO buildResult(List<DataSourceDTO> candidates, List<String> parseErrors) {
        List<String> names = new ArrayList<>();
        List<String> errors = new ArrayList<>(parseErrors);
        int success = 0;
        int failed = parseErrors.size();
        for (int i = 0; i < candidates.size(); i++) {
            DataSourceDTO dto = candidates.get(i);
            if (dto == null) {
                failed++;
                errors.add("第 " + (i + 1) + " 条连接: 连接配置不能为空");
                continue;
            }
            try {
                dataSourceService.create(dto);
                success++;
                names.add(dto.getName());
            } catch (Exception e) {
                failed++;
                String name = dto.getName();
                String label = name == null || name.isBlank() ? "第 " + (i + 1) + " 条连接" : name;
                errors.add(label + ": " + sanitizeErr(e.getMessage()));
            }
        }
        ImportResultVO vo = new ImportResultVO();
        vo.setSuccess(success);
        vo.setFailed(failed);
        vo.setNames(names);
        vo.setErrors(errors);
        return vo;
    }

    private String sanitizeErr(String msg) {
        return (msg == null || msg.isBlank()) ? "导入失败" : msg;
    }

    private Document parseXml(byte[] data) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(false);
        return factory.newDocumentBuilder().parse(new ByteArrayInputStream(data));
    }

    private String attr(Element element, String key) {
        return element.hasAttribute(key) ? element.getAttribute(key) : "";
    }

    private Integer parseInt(String value) {
        try {
            return (value == null || value.isBlank()) ? null : Integer.parseInt(value.trim());
        } catch (Exception ignore) {
            return null;
        }
    }

    private String nonBlank(String value, String fallback) {
        return (value == null || value.isBlank()) ? fallback : value.trim();
    }

    private String defaultDatabaseName(String dbType, String fileOrPath, String dbName) {
        if ("SQLITE".equalsIgnoreCase(dbType) || "DUCKDB".equalsIgnoreCase(dbType)) {
            String v = nonBlank(fileOrPath, dbName);
            return v.isBlank() ? "local.db" : v;
        }
        return nonBlank(dbName, "");
    }

    private String mapExternalDbType(String raw) {
        String v = nonBlank(raw, "").toUpperCase(Locale.ROOT);
        if (v.isBlank()) {
            return null;
        }
        if (v.contains("MYSQL") || v.contains("MARIADB") || v.contains("DORIS") || v.contains("STARROCKS")) {
            return DbTypeEnum.MYSQL.getDisplayName();
        }
        if (v.contains("POSTGRES") || v.contains("PGSQL") || v.contains("GAUSS") || v.contains("KINGBASE") || v.contains("REDSHIFT")) {
            return DbTypeEnum.POSTGRESQL.getDisplayName();
        }
        if (v.contains("OCEANBASE") && v.contains("ORACLE")) {
            return DbTypeEnum.OCEANBASE_ORACLE.getDisplayName();
        }
        if (v.contains("ORACLE")) {
            return DbTypeEnum.ORACLE.getDisplayName();
        }
        if (v.contains("SQLSERVER") || v.contains("SQL SERVER") || v.contains("MSSQL")) {
            return DbTypeEnum.SQLSERVER.getDisplayName();
        }
        if (v.contains("SQLITE")) {
            return DbTypeEnum.SQLITE.getDisplayName();
        }
        if (v.contains("CLICKHOUSE")) {
            return DbTypeEnum.CLICKHOUSE.getDisplayName();
        }
        if (v.equals("H2")) {
            return DbTypeEnum.H2.getDisplayName();
        }
        return null;
    }

    /**
     * 解析 Navicat 连接里的 SSH 隧道配置。Navicat 用 SSH="true" 开启隧道，
     * SSH_Password / SSH_Passphrase 与库密码同样经过 Navicat 加密，需用相同 cipher 解密。
     */
    private void applyNavicatSsh(DataSourceDTO dto, NavicatCipher cipher, Element conn) {
        if (!"true".equalsIgnoreCase(attr(conn, "SSH"))) {
            return;
        }
        dto.setSshEnabled(1);
        dto.setSshHost(nonBlank(attr(conn, "SSH_Host"), ""));
        Integer sshPort = parseInt(attr(conn, "SSH_Port"));
        dto.setSshPort(sshPort != null ? sshPort : 22);
        dto.setSshUsername(attr(conn, "SSH_UserName"));

        String authMethod = nonBlank(attr(conn, "SSH_AuthenMethod"), "PASSWORD").toUpperCase(Locale.ROOT);
        if (authMethod.contains("KEY") || authMethod.contains("PUBLIC")) {
            // Navicat 存的是私钥文件路径而非内容，导入端无法读取，仅保留口令并提示用户补录私钥
            dto.setSshPassphrase(decryptNavicatPassword(cipher, attr(conn, "SSH_Passphrase")));
        } else {
            dto.setSshPassword(decryptNavicatPassword(cipher, attr(conn, "SSH_Password")));
        }
    }

    private String decryptNavicatPassword(NavicatCipher cipher, String encrypted) {
        if (encrypted == null || encrypted.isBlank()) {
            return "";
        }
        try {
            return cipher.decrypt(encrypted);
        } catch (Exception ignore) {
            return encrypted;
        }
    }

    private NavicatCipher navicatCipherByVersion(String ver) {
        try {
            double v = Double.parseDouble(nonBlank(ver, "12"));
            if (v <= 1.1d) {
                return new Navicat11Cipher();
            }
        } catch (Exception ignore) {
            // ignore
        }
        return new Navicat12Cipher();
    }

    private Map<String, byte[]> readZipEntries(byte[] data) throws IOException {
        Map<String, byte[]> map = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    continue;
                }
                map.put(entry.getName(), zis.readAllBytes());
            }
        }
        return map;
    }

    private JsonNode parseDBeaverCredentials(byte[] encrypted) throws Exception {
        if (encrypted == null || encrypted.length == 0) {
            return objectMapper.createObjectNode();
        }
        try {
            byte[] decrypted = decryptDBeaver(encrypted);
            return objectMapper.readTree(decrypted);
        } catch (Exception ignore) {
            return objectMapper.readTree(encrypted);
        }
    }

    private byte[] decryptDBeaver(byte[] value) throws Exception {
        SecretKey secretKey = new SecretKeySpec(DBEAVER_LOCAL_KEY, "AES");
        Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
        byte[] iv = Arrays.copyOfRange(value, 0, 16);
        byte[] body = Arrays.copyOfRange(value, 16, value.length);
        cipher.init(Cipher.DECRYPT_MODE, secretKey, new IvParameterSpec(iv));
        return cipher.doFinal(body);
    }

    private String extractDbFromJdbc(String jdbcUrl) {
        if (jdbcUrl == null || jdbcUrl.isBlank()) {
            return "";
        }
        Matcher m = Pattern.compile("jdbc:[^:]+://[^/]+/([^?;]+)").matcher(jdbcUrl);
        if (m.find()) {
            return m.group(1);
        }
        return "";
    }

    private void fillHostAndPortFromJdbc(DataSourceDTO dto, String jdbcUrl) {
        if (jdbcUrl == null) {
            return;
        }
        Matcher m = DATAGRIP_IP_PORT.matcher(jdbcUrl);
        if (!m.find()) {
            m = JDBC_HOST_PORT.matcher(jdbcUrl);
            if (!m.find()) {
                return;
            }
        }
        dto.setHost(m.group("host"));
        dto.setPort(parseInt(m.group("port")));
    }

    private String getTagText(Element root, String tagName, String attrName) {
        NodeList list = root.getElementsByTagName(tagName);
        if (list.getLength() == 0) {
            return "";
        }
        Node n = list.item(0);
        if (!(n instanceof Element e)) {
            return n.getTextContent();
        }
        if (attrName == null) {
            return e.getTextContent();
        }
        return e.getAttribute(attrName);
    }

    private interface NavicatCipher {
        String decrypt(String text) throws Exception;
    }

    private static class Navicat12Cipher implements NavicatCipher {
        private final SecretKeySpec key = new SecretKeySpec("libcckeylibcckey".getBytes(StandardCharsets.UTF_8), "AES");
        private final IvParameterSpec iv = new IvParameterSpec("libcciv libcciv ".getBytes(StandardCharsets.UTF_8));

        @Override
        public String decrypt(String text) throws Exception {
            if (text == null || text.isBlank()) {
                return "";
            }
            Cipher c = Cipher.getInstance("AES/CBC/PKCS5Padding");
            c.init(Cipher.DECRYPT_MODE, key, iv);
            byte[] out = c.doFinal(hexToBytes(text.trim()));
            return new String(out, StandardCharsets.UTF_8);
        }
    }

    private static class Navicat11Cipher implements NavicatCipher {
        private final Cipher encryptor;
        private final Cipher decryptor;
        private final byte[] initVector;

        Navicat11Cipher() {
            try {
                MessageDigest sha1 = MessageDigest.getInstance("SHA1");
                byte[] keyBytes = sha1.digest("3DC5CA39".getBytes(StandardCharsets.UTF_8));
                SecretKeySpec key = new SecretKeySpec(keyBytes, "Blowfish");
                encryptor = Cipher.getInstance("Blowfish/ECB/NoPadding");
                decryptor = Cipher.getInstance("Blowfish/ECB/NoPadding");
                encryptor.init(Cipher.ENCRYPT_MODE, key);
                decryptor.init(Cipher.DECRYPT_MODE, key);
                initVector = encryptor.doFinal(hexToBytes("FFFFFFFFFFFFFFFF"));
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }

        @Override
        public String decrypt(String text) throws Exception {
            if (text == null || text.isBlank()) {
                return "";
            }
            byte[] in = hexToBytes(text.trim());
            byte[] cv = Arrays.copyOf(initVector, initVector.length);
            byte[] out = new byte[in.length];
            int blocks = in.length / 8;
            int left = in.length % 8;
            for (int i = 0; i < blocks; i++) {
                byte[] block = Arrays.copyOfRange(in, i * 8, i * 8 + 8);
                block = decryptor.doFinal(block);
                xor(block, cv, 8);
                System.arraycopy(block, 0, out, i * 8, 8);
                for (int j = 0; j < 8; j++) {
                    cv[j] = (byte) (cv[j] ^ in[i * 8 + j]);
                }
            }
            if (left > 0) {
                byte[] tailCv = encryptor.doFinal(cv);
                byte[] tail = Arrays.copyOfRange(in, blocks * 8, blocks * 8 + left);
                xor(tail, tailCv, left);
                System.arraycopy(tail, 0, out, blocks * 8, left);
            }
            return new String(out, StandardCharsets.UTF_8);
        }
    }

    private static void xor(byte[] src, byte[] key, int len) {
        for (int i = 0; i < len; i++) {
            src[i] = (byte) ((src[i] & 0xff) ^ (key[i] & 0xff));
        }
    }

    private static byte[] hexToBytes(String hex) {
        if (hex == null) {
            return new byte[0];
        }
        String s = hex.trim();
        if ((s.length() & 1) == 1) {
            s = "0" + s;
        }
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < s.length(); i += 2) {
            out[i / 2] = (byte) Integer.parseInt(s.substring(i, i + 2), 16);
        }
        return out;
    }
}
