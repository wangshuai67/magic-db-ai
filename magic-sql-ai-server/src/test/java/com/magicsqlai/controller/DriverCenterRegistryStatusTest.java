package com.magicsqlai.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverDownloadTask;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverDownloadTaskMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.impl.DriverCenterServiceImpl;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDateTime;
import java.util.List;

import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class DriverCenterRegistryStatusTest {

    private static final List<String> CREATED_DRIVER_KEYS = List.of(
            "custom-registry-installed", "custom-registry-unknown",
            "h2-custom", "h2-2");

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DriverDescriptorMapper descriptorMapper;

    @Autowired
    private DriverLibraryMapper libraryMapper;

    @Autowired
    private DriverCenterServiceImpl driverCenterService;

    @Autowired
    private DriverDownloadTaskMapper taskMapper;

    /**
     * Read the revision from the registry rather than hardcoding it: every curated-driver addition
     * bumps it, and a literal here turns each of those into an unrelated test failure.
     */
    @Autowired
    private com.magicsqlai.driver.registry.DriverRegistryService driverRegistryService;

    private int expectedRevision() {
        return driverRegistryService.registry().revision();
    }

    @AfterEach
    void cleanCreatedDrivers() {
        for (String driverKey : CREATED_DRIVER_KEYS) {
            DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, driverKey)
                    .last("LIMIT 1"));
            if (descriptor != null) {
                libraryMapper.delete(new LambdaQueryWrapper<DriverLibrary>()
                        .eq(DriverLibrary::getDriverId, descriptor.getId()));
                descriptorMapper.deleteById(descriptor.getId());
            }
        }
    }

    @Test
    void shouldExposeBundledAndCuratedRegistryState() throws Exception {
        mockMvc.perform(get("/api/drivers/mysql"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.distribution").value("BUNDLED"))
                .andExpect(jsonPath("$.data.runtimeKind").value("JDBC"))
                .andExpect(jsonPath("$.data.registryManaged").value(true))
                .andExpect(jsonPath("$.data.availability").value("BUILT_IN"))
                .andExpect(jsonPath("$.data.registryRevision").value(expectedRevision()));

        mockMvc.perform(get("/api/drivers/mongodb-native"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.distribution").value("BUNDLED"))
                .andExpect(jsonPath("$.data.runtimeKind").value("NATIVE"))
                .andExpect(jsonPath("$.data.registryManaged").value(true))
                .andExpect(jsonPath("$.data.availability").value("BUILT_IN"))
                .andExpect(jsonPath("$.data.registryRevision").value(expectedRevision()));
        mockMvc.perform(get("/api/drivers/mongodb"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value("mongodb-native"))
                .andExpect(jsonPath("$.data.distribution").value("BUNDLED"))
                .andExpect(jsonPath("$.data.runtimeKind").value("NATIVE"))
                .andExpect(jsonPath("$.data.availability").value("BUILT_IN"))
                .andExpect(jsonPath("$.data.driverClass").value(""))
                .andExpect(jsonPath("$.data.libraries", hasSize(0)));

        mockMvc.perform(get("/api/drivers/iotdb"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.distribution").value("CNB_CURATED"))
                .andExpect(jsonPath("$.data.runtimeKind").value("JDBC"))
                .andExpect(jsonPath("$.data.registryManaged").value(true))
                .andExpect(jsonPath("$.data.availability").value("MISSING"))
                .andExpect(jsonPath("$.data.registryRevision").value(expectedRevision()))
                .andExpect(jsonPath("$.data.libraries[0].artifactSetId")
                        .value("iotdb-jdbc-2.0.3-jar-with-dependencies"))
                // installKey folds in the registry revision, so it is derived from the registry
                // rather than pinned to a literal that dies on every revision bump. The shape
                // (64 lowercase hex chars) and stability across calls are what matter here.
                .andExpect(jsonPath("$.data.libraries[0].installKey")
                        .value(matchesPattern("^[0-9a-f]{64}$")));

        String firstKey = installKeyOf("iotdb");
        assertEquals(firstKey, installKeyOf("iotdb"), "installKey must be stable across reads");
    }

    @Test
    void shouldHideAndReconcileHistoricalMongoJdbcDescriptorAndLibrary() throws Exception {
        DriverDescriptor historical = new DriverDescriptor();
        historical.setDriverKey("mongodb");
        historical.setName("MongoDB JDBC");
        historical.setDescription("Historical MongoDB JDBC driver");
        historical.setCategory("nosql");
        historical.setDriverClass("com.mongodb.jdbc.MongoDriver");
        historical.setSampleUrl("jdbc:mongodb://127.0.0.1:27017/test");
        historical.setCustom(0);
        historical.setDisabled(0);
        descriptorMapper.insert(historical);

        DriverLibrary library = new DriverLibrary();
        library.setDriverId(historical.getId());
        library.setName("mongodb-jdbc");
        library.setType("maven");
        library.setVersion("2.1.4");
        library.setSize("");
        library.setStatus("missing");
        library.setPath("");
        library.setMavenCoords("org.mongodb:mongodb-jdbc:2.1.4");
        library.setFiles("[]");
        library.setSortOrder(0);
        libraryMapper.insert(library);

        try {
            mockMvc.perform(get("/api/drivers").param("includeDisabled", "true"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data[?(@.id == 'mongodb')]", hasSize(0)))
                    .andExpect(jsonPath("$.data[?(@.driverClass == 'com.mongodb.jdbc.MongoDriver')]", hasSize(0)))
                    .andExpect(jsonPath("$.data[?(@.id == 'mongodb-native')]", hasSize(1)));
            assertEquals(1L, descriptorMapper.selectCount(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, "mongodb")),
                    "list boundary must hide stale metadata without relying on reconciliation");

            driverCenterService.reconcileCatalog();

            assertNull(descriptorMapper.selectById(historical.getId()));
            assertNull(libraryMapper.selectById(library.getId()));
            mockMvc.perform(get("/api/drivers/mongodb-native"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.id").value("mongodb-native"))
                    .andExpect(jsonPath("$.data.runtimeKind").value("NATIVE"))
                    .andExpect(jsonPath("$.data.driverClass").value(""))
                    .andExpect(jsonPath("$.data.libraries", hasSize(0)));
        } finally {
            libraryMapper.deleteById(library.getId());
            descriptorMapper.deleteById(historical.getId());
        }
    }

    @Test
    void shouldExposeGraphDriversAsTechnicallyCuratedDownloads() throws Exception {
        mockMvc.perform(get("/api/drivers/neo4j"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.distribution").value("CNB_CURATED"))
                .andExpect(jsonPath("$.data.runtimeKind").value("JDBC"))
                .andExpect(jsonPath("$.data.registryManaged").value(true))
                .andExpect(jsonPath("$.data.availability").value("MISSING"))
                .andExpect(jsonPath("$.data.category").value("graph"))
                .andExpect(jsonPath("$.data.defaultPort").value(7687))
                .andExpect(jsonPath("$.data.defaultDatabase").value("neo4j"))
                .andExpect(jsonPath("$.data.defaultUser").value("neo4j"))
                .andExpect(jsonPath("$.data.webUrl").value("https://neo4j.com/docs/jdbc-manual/current/"))
                .andExpect(jsonPath("$.data.description").value("Neo4j 官方 JDBC 图数据库驱动"))
                .andExpect(jsonPath("$.data.libraries[0].status").value("missing"))
                .andExpect(jsonPath("$.data.libraries[0].type").value("maven"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords")
                        .value("org.neo4j:neo4j-jdbc-full-bundle:6.14.0"))
                .andExpect(jsonPath("$.data.libraries[0].artifactSetId")
                        .value("neo4j-jdbc-full-bundle-6.14.0"))
                .andExpect(jsonPath("$.data.libraries[0].installKey")
                        .value(matchesPattern("^[0-9a-f]{64}$")));

        mockMvc.perform(get("/api/drivers/orientdb"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.distribution").value("CNB_CURATED"))
                .andExpect(jsonPath("$.data.runtimeKind").value("JDBC"))
                .andExpect(jsonPath("$.data.registryManaged").value(true))
                .andExpect(jsonPath("$.data.availability").value("MISSING"))
                .andExpect(jsonPath("$.data.category").value("graph"))
                .andExpect(jsonPath("$.data.defaultPort").value(2424))
                .andExpect(jsonPath("$.data.defaultDatabase").value("demodb"))
                .andExpect(jsonPath("$.data.defaultUser").value("admin"))
                .andExpect(jsonPath("$.data.webUrl").value("https://orientdb.dev/docs/3.2.x/jdbc-driver/"))
                .andExpect(jsonPath("$.data.description").value("OrientDB JDBC 多模型图数据库驱动"))
                .andExpect(jsonPath("$.data.libraries[0].status").value("missing"))
                .andExpect(jsonPath("$.data.libraries[0].type").value("maven"))
                .andExpect(jsonPath("$.data.libraries[0].mavenCoords")
                        .value("com.orientechnologies:orientdb-jdbc:3.2.55"))
                .andExpect(jsonPath("$.data.libraries[0].artifactSetId")
                        .value("orientdb-jdbc-3.2.55"))
                .andExpect(jsonPath("$.data.libraries[0].installKey")
                        .value(matchesPattern("^[0-9a-f]{64}$")));

        String neo4jInstallKey = installKeyOf("neo4j");
        assertEquals(neo4jInstallKey, installKeyOf("neo4j"), "Neo4j installKey must be stable across reads");
        String orientdbInstallKey = installKeyOf("orientdb");
        assertEquals(orientdbInstallKey, installKeyOf("orientdb"), "OrientDB installKey must be stable across reads");
    }

    private String installKeyOf(String driverKey) throws Exception {
        String body = mockMvc.perform(get("/api/drivers/" + driverKey))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return com.jayway.jsonpath.JsonPath.read(body, "$.data.libraries[0].installKey");
    }

    @Test
    void shouldHideReservedH2WithoutDeletingHistoricalMetadata() throws Exception {
        DriverDescriptor historical = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, "h2")
                .last("LIMIT 1"));
        boolean createdByTest = historical == null;
        if (createdByTest) {
            historical = new DriverDescriptor();
            historical.setDriverKey("h2");
            historical.setName("Historical H2");
            historical.setDriverClass("org.h2.Driver");
            historical.setCustom(0);
            historical.setDisabled(0);
            descriptorMapper.insert(historical);
        }
        try {
            mockMvc.perform(get("/api/drivers"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data[*].id", not(hasItem("h2"))));
            mockMvc.perform(get("/api/drivers").param("includeDisabled", "true"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data[*].id", not(hasItem("h2"))));
            mockMvc.perform(get("/api/drivers/h2"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(404));

            assertEquals(1L, descriptorMapper.selectCount(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, "h2")));
        } finally {
            if (createdByTest) {
                descriptorMapper.deleteById(historical.getId());
            }
        }
    }

    @Test
    void shouldHideHistoricalH2DownloadTasksAndPreventCancellation() throws Exception {
        DriverDownloadTask historical = new DriverDownloadTask();
        historical.setTaskId("ut-h2-task-" + System.nanoTime());
        historical.setDriverKey("h2");
        historical.setDriverName("Historical H2");
        historical.setLibraryIndex(0);
        historical.setStatus("RUNNING");
        historical.setCurrentStep("DOWNLOADING");
        historical.setCancelable(1);
        historical.setCancelRequested(0);
        historical.setCreateTime(LocalDateTime.now());
        historical.setUpdateTime(LocalDateTime.now());
        taskMapper.insert(historical);
        try {
            mockMvc.perform(get("/api/drivers/download-tasks").param("limit", "1"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data[*].taskId", not(hasItem(historical.getTaskId()))));
            mockMvc.perform(get("/api/drivers/download-tasks/{taskId}", historical.getTaskId()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(404));
            mockMvc.perform(post("/api/drivers/download-tasks/{taskId}/cancel", historical.getTaskId()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(404));

            DriverDownloadTask stored = taskMapper.selectById(historical.getTaskId());
            assertEquals("RUNNING", stored.getStatus());
            assertEquals(0, stored.getCancelRequested());
        } finally {
            taskMapper.deleteById(historical.getTaskId());
        }
    }

    @Test
    void shouldRejectReservedH2IdButAllowNonH2CustomIds() throws Exception {
        DriverDescriptor historical = new DriverDescriptor();
        historical.setDriverKey("h2");
        historical.setName("Historical H2");
        historical.setDriverClass("org.h2.Driver");
        historical.setCustom(0);
        historical.setDisabled(0);
        descriptorMapper.insert(historical);
        try {
            mockMvc.perform(post("/api/drivers")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(driverJson("h2", "Reserved H2",
                                    "org.h2.Driver", "[]")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(400));
            mockMvc.perform(post("/api/drivers")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(driverJson("h2-custom", "Custom H2-compatible",
                                    "org.h2.Driver", "[]")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(200))
                    .andExpect(jsonPath("$.data.id").value("h2-custom"));
            mockMvc.perform(post("/api/drivers")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(driverJson("", "H2", "org.h2.Driver", "[]")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(400));

            assertNotNull(descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, "h2-custom")
                    .last("LIMIT 1")));
            assertEquals(0L, descriptorMapper.selectCount(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, "h2-2")));
        } finally {
            descriptorMapper.deleteById(historical.getId());
        }
    }

    @Test
    void shouldSeedEveryManagedDatabaseRuntimeExceptReservedH2() throws Exception {
        int expectedCount = Math.toIntExact(DbTypeEnum.getSupportedTypes().stream()
                .filter(dbType -> dbType != DbTypeEnum.H2)
                .count());

        mockMvc.perform(get("/api/drivers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.custom==false)]", hasSize(expectedCount)))
                .andExpect(jsonPath("$.data[*].id", hasItem("redis")))
                .andExpect(jsonPath("$.data[*].id", hasItem("kafka")))
                .andExpect(jsonPath("$.data[*].id", hasItem("mongodb-native")))
                .andExpect(jsonPath("$.data[*].id", not(hasItem("h2"))));

        for (String driverKey : List.of("redis", "kafka", "mongodb-native")) {
            DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, driverKey)
                    .last("LIMIT 1"));
            assertNotNull(descriptor);
            descriptorMapper.deleteById(descriptor.getId());
        }

        mockMvc.perform(get("/api/drivers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.custom==false)]", hasSize(expectedCount)))
                .andExpect(jsonPath("$.data[*].id", hasItem("redis")))
                .andExpect(jsonPath("$.data[*].id", hasItem("kafka")));

        for (Object[] nativeDriver : List.of(
                new Object[]{"redis", "nosql", "other"},
                new Object[]{"kafka", "mq", "mq"},
                new Object[]{"mongodb-native", "nosql", "document-search"})) {
            String driverKey = (String) nativeDriver[0];
            mockMvc.perform(get("/api/drivers/{driverKey}", driverKey))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.id").value(driverKey))
                    .andExpect(jsonPath("$.data.distribution").value("BUNDLED"))
                    .andExpect(jsonPath("$.data.runtimeKind").value("NATIVE"))
                    .andExpect(jsonPath("$.data.registryManaged").value(true))
                    .andExpect(jsonPath("$.data.availability").value("BUILT_IN"))
                    .andExpect(jsonPath("$.data.category").value(nativeDriver[1]))
                    .andExpect(jsonPath("$.data.primaryCategory").value(nativeDriver[2]))
                    .andExpect(jsonPath("$.data.description").value(org.hamcrest.Matchers.endsWith(" Native 客户端")))
                    .andExpect(jsonPath("$.data.driverClass").value(""))
                    .andExpect(jsonPath("$.data.sampleUrl").value(""))
                    .andExpect(jsonPath("$.data.libraries", hasSize(0)));
        }

        assertEquals(1L, descriptorMapper.selectCount(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, "redis")));
        assertEquals(1L, descriptorMapper.selectCount(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, "kafka")));

        for (Object[] vector : List.of(
                new Object[]{"qdrant", 6333},
                new Object[]{"milvus", 19530},
                new Object[]{"weaviate", 8080},
                new Object[]{"chroma", 8000})) {
            mockMvc.perform(get("/api/drivers/{driverKey}", vector[0]))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.category").value("vector"))
                    .andExpect(jsonPath("$.data.defaultPort").value(vector[1]))
                    .andExpect(jsonPath("$.data.distribution").value("BUNDLED"))
                    .andExpect(jsonPath("$.data.runtimeKind").value("NATIVE"))
                    .andExpect(jsonPath("$.data.availability").value("BUILT_IN"))
                    .andExpect(jsonPath("$.data.libraries", hasSize(0)));
        }
    }

    @Test
    void shouldIgnoreClientClaimedInstallStateForNewLibraries() throws Exception {
        String installedLibrary = """
                [{
                  "name": "custom-driver.jar",
                  "type": "jar",
                  "version": "1.0.0",
                  "size": "1 KB",
                  "status": "installed",
                  "path": "drivers/custom-registry-installed/custom-driver.jar"
                }]
                """;
        mockMvc.perform(post("/api/drivers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(driverJson("custom-registry-installed", "Custom Installed",
                                "com.example.CustomDriver", installedLibrary)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.registryManaged").value(false))
                .andExpect(jsonPath("$.data.registryRevision").value(expectedRevision()))
                .andExpect(jsonPath("$.data.availability").value("MISSING"))
                .andExpect(jsonPath("$.data.libraries[0].status").value("missing"))
                .andExpect(jsonPath("$.data.libraries[0].path").value(""))
                .andExpect(jsonPath("$.data.libraries[0].files.length()").value(0));

        mockMvc.perform(post("/api/drivers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(driverJson("custom-registry-unknown", "Custom Unknown",
                                "com.example.UnknownDriver", "[]")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.registryManaged").value(false))
                .andExpect(jsonPath("$.data.registryRevision").value(expectedRevision()))
                .andExpect(jsonPath("$.data.availability").value("UNKNOWN"));
    }

    private String driverJson(String id, String name, String driverClass, String libraries) {
        return """
                {
                  "id": "%s",
                  "name": "%s",
                  "description": "Registry status contract",
                  "category": "sql",
                  "driverClass": "%s",
                  "sampleUrl": "",
                  "icon": "icon-DB",
                  "embedded": false,
                  "promoted": false,
                  "custom": true,
                  "libraries": %s,
                  "connectionProperties": {},
                  "providerId": "generic",
                  "threadSafe": true,
                  "instantiable": true,
                  "disabled": false,
                  "driverParameters": {}
                }
                """.formatted(id, name, driverClass, libraries);
    }
}
