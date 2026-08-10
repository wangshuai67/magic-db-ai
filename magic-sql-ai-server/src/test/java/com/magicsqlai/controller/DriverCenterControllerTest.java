package com.magicsqlai.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverDownloadTask;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverDownloadTaskMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;

import java.io.ByteArrayOutputStream;
import java.time.LocalDateTime;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.hamcrest.Matchers.greaterThan;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.notNullValue;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class DriverCenterControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DriverDescriptorMapper descriptorMapper;

    @Autowired
    private DriverLibraryMapper libraryMapper;

    @Autowired
    private DriverDownloadTaskMapper downloadTaskMapper;

    @Test
    void shouldManageDriverCenterLifecycle() throws Exception {
        mockMvc.perform(get("/api/drivers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.length()", greaterThan(0)))
                .andExpect(jsonPath("$.data[*].id", hasItem("mysql")))
                .andExpect(jsonPath("$.data[*].driverClass", hasItem("com.mysql.cj.jdbc.Driver")))
                .andExpect(jsonPath("$.data[?(@.id=='mysql')].libraries[0].status", hasItem("available")));

        String createJson = """
                {
                  "id": "custom-test-driver",
                  "name": "Custom Test Driver",
                  "description": "Test driver",
                  "category": "sql",
                  "driverClass": "com.example.Driver",
                  "sampleUrl": "jdbc:example://${host}:${port}/${database}",
                  "defaultPort": 19000,
                  "defaultDatabase": "testdb",
                  "defaultUser": "tester",
                  "webUrl": "",
                  "icon": "icon-DB",
                  "embedded": false,
                  "promoted": false,
                  "custom": true,
                  "libraries": [
                    {
                      "name": "example-driver",
                      "type": "maven",
                      "version": "1.0.0",
                      "size": "",
                      "status": "missing",
                      "mavenCoords": "com.example:example-driver:1.0.0"
                    }
                  ],
                  "connectionProperties": {
                    "ssl": "false"
                  },
                  "providerId": "generic",
                  "anonymousAccess": false,
                  "allowsEmptyPassword": false,
                  "propagateDriverProperties": false,
                  "threadSafe": true,
                  "instantiable": true,
                  "disabled": false,
                  "driverParameters": {}
                }
                """;

        mockMvc.perform(post("/api/drivers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(createJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.id").value("custom-test-driver"))
                .andExpect(jsonPath("$.data.libraries[0].status").value("missing"));

        String updateJson = createJson.replace("Test driver", "Updated driver")
                .replace("\"defaultPort\": 19000", "\"defaultPort\": 19001");

        mockMvc.perform(put("/api/drivers/custom-test-driver")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(updateJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.description").value("Updated driver"))
                .andExpect(jsonPath("$.data.defaultPort").value(19001));

        MockMultipartFile jar = new MockMultipartFile(
                "file",
                "example-driver.jar",
                "application/java-archive",
                testDriverJar());

        mockMvc.perform(multipart("/api/drivers/custom-test-driver/libraries/upload").file(jar))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("installed"));

        mockMvc.perform(get("/api/drivers/custom-test-driver/classes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]").value("com.example.Driver"));

        mockMvc.perform(post("/api/drivers/custom-test-driver/copy"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(notNullValue()))
                .andExpect(jsonPath("$.data.custom").value(true))
                .andExpect(jsonPath("$.data.name").value("Custom Test Driver (副本)"));

        mockMvc.perform(delete("/api/drivers/custom-test-driver"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        mockMvc.perform(get("/api/drivers?includeDisabled=true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.id=='custom-test-driver')].disabled", hasItem(true)));

        mockMvc.perform(post("/api/drivers/custom-test-driver/restore"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        mockMvc.perform(get("/api/drivers/custom-test-driver"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.disabled").value(false));
    }

    @Test
    void shouldListDriverDownloadTasksWithH2ActiveOrderingFilterAndLimit() throws Exception {
        String driverKey = "list-contract-test";
        LocalDateTime base = LocalDateTime.of(2026, 7, 31, 12, 0);
        LambdaQueryWrapper<DriverDownloadTask> cleanup = new LambdaQueryWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getDriverKey, driverKey);
        downloadTaskMapper.delete(cleanup);
        insertDownloadTask("list-terminal-newest", driverKey, "COMPLETED", base.plusMinutes(2));
        insertDownloadTask("list-active-oldest", driverKey, "RUNNING", base);
        insertDownloadTask("list-active-newest", driverKey, "PENDING", base.plusMinutes(1));

        try {
            mockMvc.perform(get("/api/drivers/download-tasks")
                            .param("driverKey", driverKey)
                            .param("limit", "2"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(200))
                    .andExpect(jsonPath("$.data.length()").value(2))
                    .andExpect(jsonPath("$.data[0].taskId").value("list-active-newest"))
                    .andExpect(jsonPath("$.data[1].taskId").value("list-active-oldest"));
        } finally {
            downloadTaskMapper.delete(cleanup);
        }
    }

    private void insertDownloadTask(String taskId, String driverKey, String status, LocalDateTime createTime) {
        DriverDownloadTask task = new DriverDownloadTask();
        task.setTaskId(taskId);
        task.setDriverKey(driverKey);
        task.setStatus(status);
        task.setCancelable(0);
        task.setCancelRequested(0);
        task.setCreateTime(createTime);
        task.setUpdateTime(createTime);
        downloadTaskMapper.insert(task);
    }

    private byte[] testDriverJar() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (JarOutputStream jar = new JarOutputStream(out)) {
            jar.putNextEntry(new JarEntry("META-INF/services/java.sql.Driver"));
            jar.write("com.example.Driver\n".getBytes());
            jar.closeEntry();
        }
        return out.toByteArray();
    }

    @Test
    void shouldResetBuiltinDriverToDefault() throws Exception {
        mockMvc.perform(get("/api/drivers"))
                .andExpect(status().isOk());

        String updateJson = """
                {
                  "id": "mysql",
                  "name": "MySQL Changed",
                  "description": "Changed",
                  "category": "sql",
                  "driverClass": "com.mysql.cj.jdbc.Driver",
                  "sampleUrl": "jdbc:mysql://${host}:${port}/${database}",
                  "defaultPort": 3307,
                  "defaultDatabase": "mysql",
                  "defaultUser": "root",
                  "webUrl": "",
                  "icon": "icon-DB",
                  "embedded": false,
                  "promoted": false,
                  "custom": false,
                  "libraries": [],
                  "connectionProperties": {},
                  "providerId": "mysql",
                  "threadSafe": true,
                  "instantiable": true,
                  "disabled": false,
                  "driverParameters": {}
                }
                """;

        mockMvc.perform(put("/api/drivers/mysql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(updateJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("MySQL Changed"));

        mockMvc.perform(post("/api/drivers/mysql/reset"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("MySQL"))
                .andExpect(jsonPath("$.data.defaultPort").value(3306))
                .andExpect(jsonPath("$.data.custom").value(false));
    }

    @Test
    void shouldNotPersistComputedClasspathAvailabilityOnUpdate() throws Exception {
        mockMvc.perform(get("/api/drivers"))
                .andExpect(status().isOk());

        String updateJson = """
                {
                  "id": "mysql",
                  "name": "MySQL",
                  "description": "MySQL JDBC 驱动",
                  "category": "sql",
                  "driverClass": "com.mysql.cj.jdbc.Driver",
                  "sampleUrl": "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true",
                  "defaultPort": 3306,
                  "defaultDatabase": "mysql",
                  "defaultUser": "root",
                  "webUrl": "https://www.mysql.com/products/connector/",
                  "icon": "icon-DB",
                  "embedded": false,
                  "promoted": true,
                  "custom": false,
                  "libraries": [
                    {
                      "name": "mysql-connector-j",
                      "type": "maven",
                      "version": "8.3.0",
                      "size": "",
                      "status": "available",
                      "path": "classpath:com.mysql.cj.jdbc.Driver",
                      "mavenCoords": "com.mysql:mysql-connector-j:8.3.0"
                    }
                  ],
                  "connectionProperties": {},
                  "providerId": "mysql",
                  "threadSafe": true,
                  "instantiable": true,
                  "disabled": false,
                  "driverParameters": {}
                }
                """;

        mockMvc.perform(put("/api/drivers/mysql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(updateJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].status").value("available"));

        DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, "mysql")
                .last("LIMIT 1"));
        assertNotNull(descriptor);
        DriverLibrary library = libraryMapper.selectOne(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, descriptor.getId())
                .last("LIMIT 1"));
        assertNotNull(library);
        assertEquals("missing", library.getStatus());
        assertTrue(library.getPath() == null || library.getPath().isBlank());
    }

    @Test
    @DirtiesContext(methodMode = DirtiesContext.MethodMode.AFTER_METHOD)
    void shouldBackfillMissingBuiltinDriversOnUpgrade() throws Exception {
        mockMvc.perform(get("/api/drivers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[*].id", hasItem("greenplum")));

        DriverDescriptor greenplum = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, "greenplum")
                .last("LIMIT 1"));
        assertNotNull(greenplum);
        libraryMapper.delete(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, greenplum.getId()));
        descriptorMapper.deleteById(greenplum.getId());

        mockMvc.perform(get("/api/drivers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.id=='greenplum')].providerId", hasItem("postgresql")))
                .andExpect(jsonPath("$.data[?(@.id=='greenplum')].promoted", hasItem(true)))
                .andExpect(jsonPath("$.data[?(@.id=='greenplum')].defaultPort", hasItem(5432)))
                .andExpect(jsonPath("$.data[?(@.id=='greenplum')].libraries[0].mavenCoords", hasItem("org.postgresql:postgresql:42.6.2")));
    }

    @Test
    void shouldExposeMavenCoordinatesForPublicBuiltinDrivers() throws Exception {
        mockMvc.perform(get("/api/drivers/doris"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.providerId").value("mysql"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("com.mysql:mysql-connector-j:8.3.0"));
        mockMvc.perform(get("/api/drivers/oceanbase"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.providerId").value("mysql"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("com.mysql:mysql-connector-j:8.3.0"));
        mockMvc.perform(get("/api/drivers/opengauss"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.providerId").value("postgresql"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("org.postgresql:postgresql:42.6.2"));
        mockMvc.perform(get("/api/drivers/greenplum"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.providerId").value("postgresql"))
                .andExpect(jsonPath("$.data.promoted").value(true))
                .andExpect(jsonPath("$.data.defaultPort").value(5432))
                .andExpect(jsonPath("$.data.defaultDatabase").value("postgres"))
                .andExpect(jsonPath("$.data.defaultUser").value("postgres"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("org.postgresql:postgresql:42.6.2"));
        mockMvc.perform(get("/api/drivers/oceanbase-oracle"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.providerId").value("oracle"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("com.oracle.database.jdbc:ojdbc11:21.9.0.0"));
        mockMvc.perform(get("/api/drivers/db2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("com.ibm.db2:jcc:12.1.5.0"));
        mockMvc.perform(get("/api/drivers/informix"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("com.ibm.informix:jdbc:15.0.1.2"));
        mockMvc.perform(get("/api/drivers/hive"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].version").value("4.1.0"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("org.apache.hive:hive-jdbc:jar:standalone:4.1.0"));
        mockMvc.perform(get("/api/drivers/presto"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("io.prestosql:presto-jdbc:350"));
        mockMvc.perform(get("/api/drivers/apache-kylin"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("org.apache.kylin:kylin-jdbc:5.0.3"));
        mockMvc.perform(get("/api/drivers/redshift"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("com.amazon.redshift:redshift-jdbc42:2.2.7"));
        mockMvc.perform(get("/api/drivers/dm"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("com.dameng:DmJdbcDriver18:8.1.3.140"));
        mockMvc.perform(get("/api/drivers/kingbase"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("cn.com.kingbase:kingbase8:9.0.1.jre7"));
        mockMvc.perform(get("/api/drivers/kingbase-es"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("cn.com.kingbase:kingbase8:9.0.1.jre7"));
    }

    @Test
    @DirtiesContext(methodMode = DirtiesContext.MethodMode.AFTER_METHOD)
    void shouldSyncStaleBuiltinLibraryMetadata() throws Exception {
        mockMvc.perform(get("/api/drivers"))
                .andExpect(status().isOk());

        DriverDescriptor mongodb = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, "mongodb")
                .last("LIMIT 1"));
        assertNotNull(mongodb);
        libraryMapper.delete(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, mongodb.getId()));

        DriverLibrary staleLibrary = new DriverLibrary();
        staleLibrary.setDriverId(mongodb.getId());
        staleLibrary.setName("MongoDriver");
        staleLibrary.setType("jar");
        staleLibrary.setVersion("");
        staleLibrary.setSize("");
        staleLibrary.setStatus("missing");
        staleLibrary.setPath("");
        staleLibrary.setMavenCoords("");
        staleLibrary.setFiles("{}");
        staleLibrary.setSortOrder(0);
        libraryMapper.insert(staleLibrary);

        mockMvc.perform(get("/api/drivers/mongodb"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].type").value("maven"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value("org.mongodb:mongodb-jdbc:2.1.4"))
                .andExpect(jsonPath("$.data.libraries[0].status").value("missing"));

        DriverLibrary syncedLibrary = libraryMapper.selectOne(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, mongodb.getId())
                .last("LIMIT 1"));
        assertNotNull(syncedLibrary);
        assertEquals("maven", syncedLibrary.getType());
        assertEquals("org.mongodb:mongodb-jdbc:2.1.4", syncedLibrary.getMavenCoords());

        syncedLibrary.setType("jar");
        syncedLibrary.setStatus("installed");
        syncedLibrary.setPath("drivers/mongodb/mongo-driver.jar");
        syncedLibrary.setMavenCoords("");
        libraryMapper.updateById(syncedLibrary);

        mockMvc.perform(get("/api/drivers/mongodb"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.libraries[0].type").value("jar"))
                .andExpect(jsonPath("$.data.libraries[0].status").value("installed"))
                .andExpect(jsonPath("$.data.libraries[0].path").value("drivers/mongodb/mongo-driver.jar"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords").value(""));
    }
}
