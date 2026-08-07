package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.Plugin;
import com.magicsqlai.mapper.PluginMapper;
import com.magicsqlai.service.PluginService;
import com.magicsqlai.vo.PluginMarketItemVO;
import com.magicsqlai.vo.PluginToolVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

@Slf4j
@Service
@RequiredArgsConstructor
public class PluginServiceImpl implements PluginService {

    private static final TypeReference<List<PluginMarketItemVO>> MARKET_LIST = new TypeReference<>() {};
    private static final Pattern SAFE_FILE = Pattern.compile("[^a-zA-Z0-9._-]+");
    private static final Set<String> TOOL_CATEGORIES = Set.of("data", "structure", "ops", "aibi");
    private static final Set<String> EMBEDDED_KEYS = Set.of(
            "backupRestore", "serverMonitor", "dataDictionary", "sqlSnippets", "execPlan", "dataGenerator"
    );
    private static final Set<String> DIALOG_KEYS = Set.of(
            "dataSync", "dataCompare", "dataTransfer", "dataMigration", "importWizard", "erDiagram", "erModeling", "ddlExport", "batchSql"
    );

    private final PluginMapper pluginMapper;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(15))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    @Value("${app.plugins.market-url:}")
    private String marketUrl;

    @Value("${app.plugins.dir:./plugins}")
    private String pluginsDir;

    @Override
    public Plugin install(Plugin plugin) {
        LambdaQueryWrapper<Plugin> qw = new LambdaQueryWrapper<>();
        qw.eq(Plugin::getPluginKey, plugin.getPluginKey());
        if (pluginMapper.selectCount(qw) > 0) {
            throw new BusinessException("插件已存在: " + plugin.getPluginKey());
        }
        plugin.setStatus("PENDING");
        plugin.setInstallTime(LocalDateTime.now());
        pluginMapper.insert(plugin);
        return plugin;
    }

    @Override
    public Plugin installFromMarket(String pluginKey) {
        PluginMarketItemVO item = listMarket().stream()
                .filter(m -> pluginKey.equals(m.getPluginKey()))
                .findFirst()
                .orElseThrow(() -> new BusinessException("Market plugin not found: " + pluginKey));

        String localPackagePath = downloadPackageIfNeeded(item);
        Plugin plugin = getByKey(pluginKey);
        boolean creating = plugin == null;
        if (creating) {
            plugin = new Plugin();
            plugin.setPluginKey(item.getPluginKey());
            plugin.setInstallTime(LocalDateTime.now());
        }
        plugin.setName(defaultString(item.getName(), item.getPluginKey()));
        plugin.setVersion(defaultString(item.getVersion(), "1.0.0"));
        plugin.setDescription(defaultString(item.getDescription(), ""));
        plugin.setAuthor(defaultString(item.getAuthor(), "MagicDB"));
        plugin.setCategory(normalizeCategory(item.getCategory()));
        plugin.setEntryClass(encodeEntry(item));
        plugin.setJarPath(localPackagePath.isBlank() ? defaultString(item.getDownloadUrl(), "") : localPackagePath);
        plugin.setStatus("ENABLED");
        plugin.setUpdateTime(LocalDateTime.now());
        if (creating) {
            pluginMapper.insert(plugin);
        } else {
            pluginMapper.updateById(plugin);
        }
        return plugin;
    }

    @Override
    public Plugin updatePlugin(Plugin plugin) {
        pluginMapper.updateById(plugin);
        return plugin;
    }

    @Override
    public List<Plugin> listByCategory(String category) {
        LambdaQueryWrapper<Plugin> qw = new LambdaQueryWrapper<>();
        qw.eq(Plugin::getCategory, category);
        return pluginMapper.selectList(qw);
    }

    @Override
    public List<Plugin> listAll() {
        return pluginMapper.selectList(null);
    }

    @Override
    public List<PluginMarketItemVO> listMarket() {
        List<PluginMarketItemVO> items = loadMarketItems();
        Map<String, Plugin> installed = new LinkedHashMap<>();
        for (Plugin plugin : listAll()) {
            installed.put(plugin.getPluginKey(), plugin);
        }
        for (PluginMarketItemVO item : items) {
            Plugin plugin = installed.get(item.getPluginKey());
            item.setInstalled(plugin != null);
            item.setInstalledPluginId(plugin != null ? plugin.getId() : null);
            item.setInstalledStatus(plugin != null ? plugin.getStatus() : null);
            item.setCategory(normalizeCategory(item.getCategory()));
            item.setIconName(defaultString(item.getIconName(), "tools"));
            item.setEntryType(defaultString(item.getEntryType(), "external"));
        }
        return items;
    }

    @Override
    public List<PluginToolVO> listInstalledTools() {
        LambdaQueryWrapper<Plugin> qw = new LambdaQueryWrapper<>();
        qw.eq(Plugin::getStatus, "ENABLED");
        List<PluginToolVO> result = new ArrayList<>();
        for (Plugin plugin : pluginMapper.selectList(qw)) {
            PluginToolVO tool = toTool(plugin);
            if (tool != null) {
                result.add(tool);
            }
        }
        return result;
    }

    @Override
    public Plugin getByKey(String pluginKey) {
        LambdaQueryWrapper<Plugin> qw = new LambdaQueryWrapper<>();
        qw.eq(Plugin::getPluginKey, pluginKey);
        return pluginMapper.selectOne(qw);
    }

    @Override
    public void uninstall(Long id) {
        pluginMapper.deleteById(id);
    }

    @Override
    public void toggleStatus(Long id, String status) {
        Plugin plugin = pluginMapper.selectById(id);
        if (plugin == null) throw new BusinessException("插件不存在");
        plugin.setStatus(status);
        plugin.setUpdateTime(LocalDateTime.now());
        pluginMapper.updateById(plugin);
    }

    private List<PluginMarketItemVO> loadMarketItems() {
        if (marketUrl != null && !marketUrl.isBlank()) {
            try {
                HttpRequest request = HttpRequest.newBuilder(URI.create(marketUrl.trim()))
                        .timeout(Duration.ofSeconds(20))
                        .GET()
                        .build();
                HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
                if (response.statusCode() >= 200 && response.statusCode() < 300) {
                    JsonNode root = objectMapper.readTree(response.body());
                    JsonNode tools = root.isArray() ? root : root.path("tools");
                    if (tools.isArray()) {
                        return objectMapper.convertValue(tools, MARKET_LIST);
                    }
                }
                log.warn("[plugin] market-url returned status={}", response.statusCode());
            } catch (Exception e) {
                log.warn("[plugin] failed to load remote market, fallback to built-in catalog: {}", e.getMessage());
            }
        }
        return defaultMarket();
    }

    private List<PluginMarketItemVO> defaultMarket() {
        return List.of(
                marketItem("magic.sql-snippets-plus", "SQL Snippets Plus", "1.0.0",
                        "Curated SQL snippet workspace for reusable database operations.",
                        "MagicDB", "aibi", "sql", "builtin", "embedded:sqlSnippets"),
                marketItem("magic.execution-plan-lab", "Execution Plan Lab", "1.0.0",
                        "Open the visual execution-plan analyzer as an installable local tool.",
                        "MagicDB", "aibi", "page_explain_plan", "builtin", "embedded:execPlan"),
                marketItem("magic.schema-compare-shortcut", "Schema Compare Shortcut", "1.0.0",
                        "Adds a market-installed shortcut to the schema comparison workflow.",
                        "MagicDB", "structure", "details", "route", "/schema-compare"),
                marketItem("magic.data-migration-lab", "Data Migration Lab", "1.0.0",
                        "Installable entry for heterogeneous database migration with type-mapping guidance.",
                        "MagicDB", "data", "transfer_export", "builtin", "dialog:dataMigration"),
                marketItem("magic.data-generator-lab", "Data Generator Lab", "1.0.0",
                        "Installable entry for batch test-data generation and AI rule inference.",
                        "MagicDB", "data", "create", "builtin", "embedded:dataGenerator")
        );
    }

    private PluginMarketItemVO marketItem(String key, String name, String version, String description,
                                          String author, String category, String iconName,
                                          String entryType, String entryRef) {
        PluginMarketItemVO item = new PluginMarketItemVO();
        item.setPluginKey(key);
        item.setName(name);
        item.setVersion(version);
        item.setDescription(description);
        item.setAuthor(author);
        item.setCategory(category);
        item.setIconName(iconName);
        item.setEntryType(entryType);
        item.setEntryRef(entryRef);
        item.setInstalled(false);
        return item;
    }

    private PluginToolVO toTool(Plugin plugin) {
        String category = normalizeCategory(plugin.getCategory());
        if (!TOOL_CATEGORIES.contains(category)) {
            return null;
        }
        Entry entry = parseEntry(plugin.getEntryClass());
        if (entry.type().isBlank()) {
            return null;
        }
        PluginToolVO tool = new PluginToolVO();
        tool.setId("plugin-" + plugin.getPluginKey());
        tool.setPluginKey(plugin.getPluginKey());
        tool.setName(plugin.getName());
        tool.setDescription(plugin.getDescription());
        tool.setIconName(iconNameFromEntry(entry.ref()));
        tool.setCategory(category);
        tool.setStatus("live");
        tool.setEntryType(entry.type());
        tool.setEntryRef(entry.ref());
        tool.setInstalledStatus(plugin.getStatus());

        if ("route".equals(entry.type())) {
            tool.setLaunchType("page");
            tool.setRoute(entry.ref());
        } else if ("external".equals(entry.type())) {
            tool.setLaunchType("external");
            tool.setRemoteUrl(defaultString(plugin.getJarPath(), entry.ref()));
        } else if ("builtin".equals(entry.type())) {
            applyBuiltinEntry(tool, entry.ref());
        } else {
            tool.setLaunchType("external");
            tool.setRemoteUrl(defaultString(plugin.getJarPath(), entry.ref()));
        }
        return tool;
    }

    private void applyBuiltinEntry(PluginToolVO tool, String ref) {
        Entry nested = parseEntry(ref);
        String type = nested.type().isBlank() ? "embedded" : nested.type();
        String key = nested.type().isBlank() ? ref : nested.ref();
        if ("route".equals(type)) {
            tool.setLaunchType("page");
            tool.setRoute(key);
        } else if ("dialog".equals(type) && DIALOG_KEYS.contains(key)) {
            tool.setLaunchType("dialog");
            tool.setDialogKey(key);
        } else if (EMBEDDED_KEYS.contains(key)) {
            tool.setLaunchType("embedded");
            tool.setEmbeddedKey(key);
        } else {
            tool.setLaunchType("external");
            tool.setRemoteUrl(key);
        }
    }

    private String downloadPackageIfNeeded(PluginMarketItemVO item) {
        String url = defaultString(item.getDownloadUrl(), "");
        if (url.isBlank()) {
            return "";
        }
        URI uri = URI.create(url);
        String scheme = defaultString(uri.getScheme(), "").toLowerCase(Locale.ROOT);
        if (!"http".equals(scheme) && !"https".equals(scheme)) {
            throw new BusinessException("Unsupported plugin download URL: " + url);
        }
        try {
            HttpRequest request = HttpRequest.newBuilder(uri)
                    .timeout(Duration.ofSeconds(60))
                    .GET()
                    .build();
            HttpResponse<byte[]> response = httpClient.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new BusinessException("Plugin download failed, status=" + response.statusCode());
            }
            byte[] bytes = response.body();
            verifyChecksum(item, bytes);
            Path targetDir = Path.of(pluginsDir, safeFilename(item.getPluginKey()), safeFilename(item.getVersion()));
            Files.createDirectories(targetDir);
            String fileName = safeFilename(filenameFromUri(uri, item.getPluginKey() + "-" + item.getVersion() + ".plugin"));
            Path target = targetDir.resolve(fileName);
            Files.write(target, bytes, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING);
            return target.toAbsolutePath().toString();
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("Plugin download failed: " + e.getMessage(), e);
        }
    }

    private void verifyChecksum(PluginMarketItemVO item, byte[] bytes) {
        String expected = defaultString(item.getChecksumSha256(), "");
        if (expected.isBlank()) {
            return;
        }
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            String actual = toHex(digest.digest(bytes));
            if (!actual.equalsIgnoreCase(expected)) {
                throw new BusinessException("Plugin checksum mismatch: " + item.getPluginKey());
            }
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("Plugin checksum failed: " + e.getMessage(), e);
        }
    }

    private String encodeEntry(PluginMarketItemVO item) {
        return defaultString(item.getEntryType(), "external") + ":" + defaultString(item.getEntryRef(), "");
    }

    private Entry parseEntry(String value) {
        String raw = defaultString(value, "");
        int idx = raw.indexOf(':');
        if (idx < 0) {
            return new Entry("", raw);
        }
        return new Entry(raw.substring(0, idx), raw.substring(idx + 1));
    }

    private String normalizeCategory(String category) {
        String value = defaultString(category, "aibi").toLowerCase(Locale.ROOT);
        return TOOL_CATEGORIES.contains(value) ? value : "aibi";
    }

    private String iconNameFromEntry(String ref) {
        if (ref.contains("sqlSnippets")) return "sql";
        if (ref.contains("execPlan")) return "page_explain_plan";
        if (ref.contains("dataGenerator")) return "create";
        if (ref.contains("dataMigration")) return "transfer_export";
        if (ref.contains("schema-compare")) return "details";
        return "tools";
    }

    private String filenameFromUri(URI uri, String fallback) {
        String path = defaultString(uri.getPath(), "");
        int slash = path.lastIndexOf('/');
        String name = slash >= 0 ? path.substring(slash + 1) : path;
        return name.isBlank() ? fallback : name;
    }

    private String safeFilename(String value) {
        return SAFE_FILE.matcher(defaultString(value, "plugin")).replaceAll("_");
    }

    private String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    private String defaultString(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }

    private record Entry(String type, String ref) {}
}
