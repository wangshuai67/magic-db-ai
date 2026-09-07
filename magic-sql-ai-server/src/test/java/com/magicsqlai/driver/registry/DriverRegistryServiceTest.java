package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.exc.ValueInstantiationException;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DriverRegistryServiceTest {

    @Test
    void loadsClasspathRegistryAndIndexesBundledDrivers() {
        DriverRegistryService service = new DriverRegistryService(new ObjectMapper());

        assertEquals(17, service.registry().revision());
        assertEquals(54, service.registry().drivers().size());
        assertEquals("mysql", service.findDriver("MYSQL").orElseThrow().id());
        assertTrue(service.findDriver("MONGODB").isEmpty());
        assertTrue(service.findDriver("mongodb-jdbc").isEmpty());
        RegistryDriver mongodbNative = service.findDriver("MONGODB_NATIVE").orElseThrow();
        assertEquals("mongodb-native", mongodbNative.id());
        assertEquals("MongoDB", mongodbNative.displayName());
        assertEquals("BUNDLED", mongodbNative.distribution());
        assertEquals("NATIVE", mongodbNative.runtimeKind());
        assertEquals("", mongodbNative.driverClass());
        assertEquals("", mongodbNative.sampleUrl());
        assertTrue(mongodbNative.artifactSets() == null || mongodbNative.artifactSets().isEmpty());
        assertEquals("mysql", service.findDriver("SELECTDB").orElseThrow().id());
        assertEquals("mysql", service.findDriver("MANTICORE").orElseThrow().id());
        assertEquals("postgresql", service.findDriver("pgsql").orElseThrow().id());
        assertEquals("postgresql", service.findDriver("CLOUDBERRY").orElseThrow().id());
        assertEquals("postgresql", service.findDriver("QUESTDB").orElseThrow().id());
        assertEquals("NATIVE", service.findDriver("redis").orElseThrow().runtimeKind());
        assertEquals("NATIVE", service.findDriver("QDRANT").orElseThrow().runtimeKind());
        assertEquals("NATIVE", service.findDriver("MILVUS").orElseThrow().runtimeKind());
        assertEquals("NATIVE", service.findDriver("WEAVIATE").orElseThrow().runtimeKind());
        assertEquals("NATIVE", service.findDriver("CHROMA").orElseThrow().runtimeKind());
        RegistryDriver neo4j = service.findDriver("NEO4J").orElseThrow();
        assertEquals("neo4j", neo4j.id());
        assertEquals("CNB_CURATED", neo4j.distribution());
        assertEquals(1, neo4j.artifactSets().size());
        assertEquals("neo4j-jdbc-full-bundle-6.14.0", neo4j.artifactSets().get(0).id());
        RegistryDriver orientdb = service.findDriver("orient").orElseThrow();
        assertEquals("orientdb", orientdb.id());
        assertEquals("CNB_CURATED", orientdb.distribution());
        assertEquals(1, orientdb.artifactSets().size());
        assertEquals("orientdb-jdbc-3.2.55", orientdb.artifactSets().get(0).id());
        RegistryDriver redshift = service.findDriver("REDSHIFT").orElseThrow();
        assertEquals("com.amazon.redshift.Driver", redshift.driverClass());
        assertEquals(List.of("com.amazon.redshift.Driver"), redshift.expectedClasses());
        assertEquals("jdbc:redshift://127.0.0.1:5439/dev", redshift.sampleUrl());
        assertEquals(1, redshift.artifactSets().size());
        assertEquals("redshift-jdbc42-2.2.7", redshift.artifactSets().get(0).id());

        RegistryDriver gbase8s = service.findDriver("GBASE8S").orElseThrow();
        assertEquals("gbase8s", gbase8s.id());
        assertEquals("com.gbasedbt.jdbc.Driver", gbase8s.driverClass());
        assertEquals("gbase8s-jdbc-3.6.3.2", gbase8s.artifactSets().get(0).id());
        assertEquals(1, gbase8s.artifactSets().get(0).artifacts().size());
        assertEquals(2_943_130L, gbase8s.artifactSets().get(0).artifacts().stream()
                .mapToLong(LockedArtifact::size).sum());
        RegistryDriver xugudb = service.findDriver("XUGUDB").orElseThrow();
        assertEquals("xugudb", xugudb.id());
        assertEquals("com.xugu.cloudjdbc.Driver", xugudb.driverClass());
        assertEquals("xugu-jdbc-12.3.8", xugudb.artifactSets().get(0).id());
        assertEquals(4, xugudb.artifactSets().get(0).artifacts().size());
        assertEquals(2_077_853L, xugudb.artifactSets().get(0).artifacts().stream()
                .mapToLong(LockedArtifact::size).sum());
        RegistryDriver bigquery = service.findDriver("BIGQUERY").orElseThrow();
        assertEquals("bigquery", bigquery.id());
        assertEquals("com.google.cloud.bigquery.jdbc.BigQueryDriver", bigquery.driverClass());
        assertEquals("jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=test;OAuthType=3",
                bigquery.sampleUrl());
        assertEquals("google-cloud-bigquery-jdbc-1.2.0", bigquery.artifactSets().get(0).id());
        assertEquals(107, bigquery.artifactSets().get(0).artifacts().size());
        assertEquals(63_039_877L, bigquery.artifactSets().get(0).artifacts().stream()
                .mapToLong(LockedArtifact::size).sum());
        RegistryDriver elasticsearch = service.findDriver("ELASTICSEARCH").orElseThrow();
        assertEquals("elasticsearch", elasticsearch.id());
        assertEquals("org.elasticsearch.xpack.sql.jdbc.EsDriver", elasticsearch.driverClass());
        assertEquals("elasticsearch-8.11.3", elasticsearch.artifactSets().get(0).id());
        assertEquals(1, elasticsearch.artifactSets().get(0).artifacts().size());
        assertEquals(835_814L, elasticsearch.artifactSets().get(0).artifacts().stream()
                .mapToLong(LockedArtifact::size).sum());

        RegistryDriver cassandra = service.findDriver("CASSANDRA").orElseThrow();
        assertEquals("cassandra", cassandra.id());
        assertEquals("com.ing.data.cassandra.jdbc.CassandraDriver", cassandra.driverClass());
        assertEquals(List.of("com.ing.data.cassandra.jdbc.CassandraDriver"), cassandra.expectedClasses());
        assertEquals("jdbc:cassandra://host1--host2:9042/keyspace1?localdatacenter=DC1", cassandra.sampleUrl());
        assertEquals("cassandra-jdbc-4.12.0", cassandra.artifactSets().get(0).id());
        assertEquals(44, cassandra.artifactSets().get(0).artifacts().size());
        assertEquals(22_461_048L, cassandra.artifactSets().get(0).artifacts().stream()
                .mapToLong(LockedArtifact::size).sum());

        RegistryDriver databend = service.findDriver("DATABEND").orElseThrow();
        assertEquals("databend", databend.id());
        assertEquals("com.databend.jdbc.DatabendDriver", databend.driverClass());
        assertEquals(List.of("com.databend.jdbc.DatabendDriver"), databend.expectedClasses());
        assertEquals("jdbc:databend://localhost:8000/default", databend.sampleUrl());
        assertEquals("databend-jdbc-0.4.6", databend.artifactSets().get(0).id());
        LockedArtifact databendArtifact = databend.artifactSets().get(0).artifacts().get(0);
        assertTrue(databendArtifact.sourceType() == null);
        assertEquals(ArtifactSourceType.MAVEN_CENTRAL, databendArtifact.effectiveSourceType());

        RegistryDriver databricks = service.findDriver("DATABRICKS").orElseThrow();
        assertEquals("databricks", databricks.id());
        assertEquals("com.databricks.client.jdbc.Driver", databricks.driverClass());
        assertEquals(List.of("com.databricks.client.jdbc.Driver"), databricks.expectedClasses());
        assertEquals("jdbc:databricks://example.cloud.databricks.com:443/default;httpPath=/sql/1.0/warehouses/abcdef0123456789;AuthMech=3;UID=token;PWD=dummy",
                databricks.sampleUrl());
        assertEquals("databricks-jdbc-3.3.3", databricks.artifactSets().get(0).id());

        RegistryDriver yashandb = service.findDriver("YASHANDB").orElseThrow();
        assertEquals("yashandb", yashandb.id());
        assertEquals("com.yashandb.jdbc.Driver", yashandb.driverClass());
        assertEquals(List.of("com.yashandb.jdbc.Driver"), yashandb.expectedClasses());
        assertEquals("jdbc:yasdb://localhost:1688/yasdb", yashandb.sampleUrl());
        assertEquals("yashandb-jdbc-1.10.7", yashandb.artifactSets().get(0).id());

        RegistryDriver iris = service.findDriver("IRIS").orElseThrow();
        assertEquals("iris", iris.id());
        assertEquals("com.intersystems.jdbc.IRISDriver", iris.driverClass());
        assertEquals(List.of("com.intersystems.jdbc.IRISDriver"), iris.expectedClasses());
        assertEquals("jdbc:IRIS://127.0.0.1:1972/User", iris.sampleUrl());
        assertEquals("intersystems-jdbc-3.10.5", iris.artifactSets().get(0).id());

        RegistryDriver access = service.findDriver("ACCESS").orElseThrow();
        assertEquals("access", access.id());
        assertEquals("net.ucanaccess.jdbc.UcanaccessDriver", access.driverClass());
        assertEquals(List.of("net.ucanaccess.jdbc.UcanaccessDriver"), access.expectedClasses());
        assertEquals("jdbc:ucanaccess://./data/demo.accdb", access.sampleUrl());
        assertEquals("ucanaccess-5.1.6", access.artifactSets().get(0).id());
        assertEquals(10, access.artifactSets().get(0).artifacts().size());
        assertEquals(10_909_709L, access.artifactSets().get(0).artifacts().stream()
                .mapToLong(LockedArtifact::size).sum());

        RegistryDriver athena = service.findDriver("ATHENA").orElseThrow();
        assertEquals("athena", athena.id());
        assertEquals("com.amazon.athena.jdbc.AthenaDriver", athena.driverClass());
        assertEquals(List.of("com.amazon.athena.jdbc.AthenaDriver"), athena.expectedClasses());
        assertEquals("jdbc:athena://Region=us-east-1;WorkGroup=primary;", athena.sampleUrl());
        assertEquals("athena-jdbc-with-dependencies-3.7.0", athena.artifactSets().get(0).id());
        assertEquals(1, athena.artifactSets().get(0).artifacts().size());
        assertEquals(33_048_720L, athena.artifactSets().get(0).artifacts().stream()
                .mapToLong(LockedArtifact::size).sum());
        assertEquals(ArtifactSourceType.VENDOR_DIRECT,
                athena.artifactSets().get(0).artifacts().get(0).effectiveSourceType());

        assertEquals(19, service.registry().drivers().stream()
                .filter(driver -> "BUNDLED".equals(driver.distribution())).count());
        assertEquals(35, service.registry().drivers().stream().filter(RegistryDriver::isCurated).count());
        assertTrue(service.findArtifactSet("missing").isEmpty());
    }

    @Test
    void rejectsCnbRepositoryWithoutCiOnlyPublishCredentials() {
        DriverRegistry valid = registryWithCurated(set("demo-set", "com.example", "demo-driver", "1.0.0"));
        DriverRegistry invalid = new DriverRegistry(valid.schemaVersion(), valid.revision(), valid.minimumAppVersion(),
                List.of(
                        new RegistryRepository("cnb-curated", 1, null, "CNB_MAVEN_REPO_URL", true),
                        valid.repositories().get(1),
                        valid.repositories().get(2)),
                valid.drivers());

        assertThrows(IllegalStateException.class, () -> new DriverRegistryService(invalid));
    }

    @Test
    void findsCuratedExactRootAndRejectsUnreviewedCoordinates() {
        ArtifactSet set = set("demo-set", "com.example", "demo-driver", "1.0.0");
        DriverRegistryService service = new DriverRegistryService(registryWithCurated(set));

        DriverRegistryService.CuratedSelection selection = service.requireCurated(
                "DEMO_DB", "com.example:demo-driver:1.0.0");

        assertEquals("demo", selection.driver().id());
        assertEquals("demo-set", selection.artifactSet().id());
        assertThrows(IllegalArgumentException.class,
                () -> service.requireCurated("demo", "com.example:other:1.0.0"));
    }

    @Test
    void failsFastOnDuplicateArtifactSetAndUnsafeManagedVersion() {
        ArtifactSet first = set("same", "com.example", "one", "1.0.0");
        ArtifactSet duplicateId = set("same", "com.example", "two", "1.0.0");
        DriverRegistry duplicateRegistry = registryWithCurated(first, duplicateId);
        assertThrows(IllegalStateException.class, () -> new DriverRegistryService(duplicateRegistry));

        for (String version : List.of(
                "1.0-SNAPSHOT", "../1.0", "1/0", "1:0", ".", "..")) {
            ArtifactSet unsafe = set("unsafe", "com.example", "demo", version);
            assertThrows(IllegalStateException.class,
                    () -> new DriverRegistryService(registryWithCurated(unsafe)),
                    version);
        }
        assertThrows(IllegalArgumentException.class,
                () -> set("unsafe", "com.example", "demo", "1\\0"));
    }

    @Test
    void explicitRootMayBeNonFirstButMissingRootFailsFast() {
        Gavec root = new Gavec("com.example", "root", "1.0.0", "jar", "");
        Gavec dependency = new Gavec("com.example", "dependency", "1.0.0", "jar", "");
        ArtifactSet rootSecond = new ArtifactSet("root-second", true, root,
                List.of(locked(dependency), locked(root)));
        DriverRegistryService service = new DriverRegistryService(registryWithCurated(rootSecond));

        assertEquals(root, rootSecond.root());
        assertEquals("root-second", service.requireCurated("demo", root.rootCoordinates()).artifactSet().id());
        assertThrows(IllegalArgumentException.class,
                () -> new ArtifactSet("missing-root", true, root, List.of(locked(dependency))));
    }

    @Test
    void allowsSameBinaryLockAcrossArtifactSetsRegardlessOfLicenseReview() {
        Gavec shared = new Gavec("com.example", "shared", "1.0.0", "jar", "");
        LockedArtifact first = locked(shared);
        CuratedLicenseReview differentReview = new CuratedLicenseReview("Apache-2.0", "APPROVED", true,
                List.of("https://licenses.example.invalid/other-review"));
        LockedArtifact second = new LockedArtifact(shared, first.size(), first.sha256(), first.canonicalSource(),
                differentReview);

        DriverRegistryService service = new DriverRegistryService(registryWithCurated(
                new ArtifactSet("first", true, shared, List.of(first)),
                new ArtifactSet("second", true, shared, List.of(second))));

        assertEquals(first, service.findArtifactSet("first").orElseThrow().artifacts().get(0));
        assertEquals(second, service.findArtifactSet("second").orElseThrow().artifacts().get(0));
    }

    @Test
    void rejectsCrossArtifactSetSha256Conflict() {
        Gavec shared = new Gavec("com.example", "shared", "1.0.0", "jar", "");
        LockedArtifact first = locked(shared);
        LockedArtifact conflicting = new LockedArtifact(shared, first.size(), "1".repeat(64),
                first.canonicalSource(), first.licenseReview());

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new DriverRegistryService(registryWithCurated(
                        new ArtifactSet("first", true, shared, List.of(first)),
                        new ArtifactSet("second", true, shared, List.of(conflicting)))));

        assertEquals("驱动 registry 校验失败: 跨 artifactSet GAVEC sha256 冲突: " + shared.canonical(),
                error.getMessage());
    }

    @Test
    void rejectsCrossArtifactSetSizeConflict() {
        Gavec shared = new Gavec("com.example", "shared", "1.0.0", "jar", "");
        LockedArtifact first = locked(shared);
        LockedArtifact conflicting = new LockedArtifact(shared, 2, first.sha256(),
                first.canonicalSource(), first.licenseReview());

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new DriverRegistryService(registryWithCurated(
                        new ArtifactSet("first", true, shared, List.of(first)),
                        new ArtifactSet("second", true, shared, List.of(conflicting)))));

        assertEquals("驱动 registry 校验失败: 跨 artifactSet GAVEC size 冲突: " + shared.canonical(),
                error.getMessage());
    }

    @Test
    void rejectsCrossArtifactSetCanonicalSourceConflict() {
        Gavec shared = new Gavec("com.example", "shared", "1.0.0", "jar", "");
        LockedArtifact first = locked(shared);
        String differentSource = first.canonicalSource().replace(
                "https://repo.maven.apache.org", "HTTPS://REPO.MAVEN.APACHE.ORG");
        LockedArtifact conflicting = new LockedArtifact(shared, first.size(), first.sha256(),
                differentSource, first.licenseReview());

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new DriverRegistryService(registryWithCurated(
                        new ArtifactSet("first", true, shared, List.of(first)),
                        new ArtifactSet("second", true, shared, List.of(conflicting)))));

        assertEquals("驱动 registry 校验失败: 跨 artifactSet GAVEC canonicalSource 冲突: "
                + shared.canonical(), error.getMessage());
    }

    @Test
    void rejectsDuplicateNonRootGavecWithinArtifactSet() {
        Gavec root = new Gavec("com.example", "root", "1.0.0", "jar", "");
        Gavec dependency = new Gavec("com.example", "dependency", "1.0.0", "jar", "");
        ArtifactSet duplicateDependency = new ArtifactSet("duplicate-dependency", true, root,
                List.of(locked(root), locked(dependency), locked(dependency)));

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new DriverRegistryService(registryWithCurated(duplicateDependency)));

        assertEquals("驱动 registry 校验失败: artifactSet 内重复 GAVEC: " + dependency.canonical()
                + " (duplicate-dependency)", error.getMessage());
    }

    @Test
    void acceptsVendorDirectOnlyAsSingleRootArtifact() {
        LockedArtifact vendor = athenaVendorDirect();
        ArtifactSet set = new ArtifactSet("athena-jdbc-with-dependencies-3.7.0", true,
                vendor.gavec(), List.of(vendor));

        DriverRegistryService service = new DriverRegistryService(registryWithCurated(set));

        LockedArtifact loaded = service.findArtifactSet("athena-jdbc-with-dependencies-3.7.0")
                .orElseThrow().artifacts().get(0);
        assertEquals(ArtifactSourceType.VENDOR_DIRECT, loaded.effectiveSourceType());
    }

    @Test
    void rejectsVendorDirectArtifactWhenItIsNotTheSetRoot() {
        LockedArtifact vendor = athenaVendorDirect();
        Gavec root = new Gavec("com.example", "root", "1.0.0", "jar", "");
        ArtifactSet set = new ArtifactSet("vendor-dependency", true, root,
                List.of(locked(root), vendor));

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new DriverRegistryService(registryWithCurated(set)));

        assertEquals("驱动 registry 校验失败: VENDOR_DIRECT lockedArtifact 必须是 artifactSet root: vendor-dependency",
                error.getMessage());
    }

    @Test
    void rejectsVendorDirectRootWhenSetContainsAnotherArtifact() {
        LockedArtifact vendor = athenaVendorDirect();
        Gavec dependency = new Gavec("com.example", "dependency", "1.0.0", "jar", "");
        ArtifactSet set = new ArtifactSet("vendor-with-dependency", true, vendor.gavec(),
                List.of(vendor, locked(dependency)));

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new DriverRegistryService(registryWithCurated(set)));

        assertEquals("驱动 registry 校验失败: VENDOR_DIRECT artifactSet 必须只含一个 artifact: vendor-with-dependency",
                error.getMessage());
    }

    @Test
    void crossSetIdentityTreatsMissingAndExplicitMavenCentralAsEquivalent() {
        Gavec shared = new Gavec("com.example", "shared-central", "1.0.0", "jar", "");
        LockedArtifact omitted = locked(shared);
        LockedArtifact explicit = new LockedArtifact(shared, omitted.size(), omitted.sha256(),
                omitted.canonicalSource(), omitted.licenseReview(), ArtifactSourceType.MAVEN_CENTRAL);

        DriverRegistryService service = new DriverRegistryService(registryWithCurated(
                new ArtifactSet("central-omitted", true, shared, List.of(omitted)),
                new ArtifactSet("central-explicit", true, shared, List.of(explicit))));

        assertEquals(ArtifactSourceType.MAVEN_CENTRAL,
                service.findArtifactSet("central-omitted").orElseThrow().artifacts().get(0).effectiveSourceType());
        assertEquals(ArtifactSourceType.MAVEN_CENTRAL,
                service.findArtifactSet("central-explicit").orElseThrow().artifacts().get(0).effectiveSourceType());
    }

    @Test
    void rejectsCrossArtifactSetEffectiveSourceTypeConflictBeforeSourceUrlConflict() {
        LockedArtifact vendor = athenaVendorDirect();
        Gavec gavec = vendor.gavec();
        LockedArtifact central = new LockedArtifact(gavec, vendor.size(), vendor.sha256(),
                "https://repo.maven.apache.org/maven2/com/magicsqlai/curated/vendor/amazon/athena/"
                        + "athena-jdbc-with-dependencies/3.7.0/athena-jdbc-with-dependencies-3.7.0.jar",
                vendor.licenseReview());

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new DriverRegistryService(registryWithCurated(
                        new ArtifactSet("vendor-direct", true, gavec, List.of(vendor)),
                        new ArtifactSet("central", true, gavec, List.of(central)))));

        assertEquals("驱动 registry 校验失败: 跨 artifactSet GAVEC sourceType 冲突: " + gavec.canonical(),
                error.getMessage());
    }

    @Test
    void rejectsCrossArtifactSetArchiveSourceConflict() {
        Gavec gavec = new Gavec("com.magicsqlai.curated.vendor.test", "driver", "1.0.0", "jar", "");
        String url = "https://cnb.cool/example/driver.tar.zst";
        CuratedLicenseReview review = new CuratedLicenseReview("MIT", "APPROVED", true,
                List.of("https://licenses.example.invalid/review"));
        LockedArtifact first = new LockedArtifact(gavec, 1, "0".repeat(64), url, review,
                ArtifactSourceType.VENDOR_DIRECT,
                new ArchiveSource(url, 10, "1".repeat(64), ArchiveFormat.TAR_ZSTD, "drivers/driver.jar"));
        LockedArtifact conflicting = new LockedArtifact(gavec, 1, "0".repeat(64), url, review,
                ArtifactSourceType.VENDOR_DIRECT,
                new ArchiveSource(url, 11, "1".repeat(64), ArchiveFormat.TAR_ZSTD, "drivers/driver.jar"));

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new DriverRegistryService(registryWithCurated(
                        new ArtifactSet("archive-one", true, gavec, List.of(first)),
                        new ArtifactSet("archive-two", true, gavec, List.of(conflicting)))));

        assertEquals("驱动 registry 校验失败: 跨 artifactSet GAVEC archiveSource 冲突: " + gavec.canonical(),
                error.getMessage());
    }

    @Test
    void jacksonCannotBypassLockedModelOrRootGates() {
        ObjectMapper mapper = new ObjectMapper();
        String unsafeLock = """
                {
                  "gavec":{"groupId":"com.example","artifactId":"demo","version":"1.0.0","extension":"jar","classifier":""},
                  "size":1,
                  "sha256":"0000000000000000000000000000000000000000000000000000000000000000",
                  "canonicalSource":"https://repo.maven.apache.org/maven2/com/example/demo/1.0.0/demo-1.0.0.jar?token=placeholder",
                  "licenseReview":{"spdx":"MIT","reviewStatus":"APPROVED","redistributable":true,"evidence":["https://licenses.example.invalid/review"]}
                }
                """;
        String missingRoot = """
                {
                  "id":"missing-root",
                  "dependencyClosureComplete":true,
                  "artifacts":[{
                    "gavec":{"groupId":"com.example","artifactId":"demo","version":"1.0.0","extension":"jar","classifier":""},
                    "size":1,
                    "sha256":"0000000000000000000000000000000000000000000000000000000000000000",
                    "canonicalSource":"https://repo.maven.apache.org/maven2/com/example/demo/1.0.0/demo-1.0.0.jar",
                    "licenseReview":{"spdx":"MIT","reviewStatus":"APPROVED","redistributable":true,"evidence":["https://licenses.example.invalid/review"]}
                  }]
                }
                """;

        assertThrows(ValueInstantiationException.class,
                () -> mapper.readValue(unsafeLock, LockedArtifact.class));
        assertThrows(ValueInstantiationException.class,
                () -> mapper.readValue(missingRoot, ArtifactSet.class));
        assertThrows(IllegalArgumentException.class,
                () -> new RegistryDriver("native", "Native", "BUNDLED", "NATIVE", "jdbc:native:test",
                        List.of(), "", List.of("NATIVE"), List.of(), List.of(), null));
    }

    private static DriverRegistry registryWithCurated(ArtifactSet... sets) {
        List<RegistryDriver> drivers = new ArrayList<>(bundled());
        drivers.add(new RegistryDriver("demo", "Demo", "CNB_CURATED", "JDBC",
                "jdbc:demo://127.0.0.1/test", List.of("com.example.DemoDriver"), "com.example.DemoDriver",
                List.of("DEMO_DB"), List.of("demo-alias"), List.of(), List.of(sets)));
        return new DriverRegistry("driver-registry-v1", 1, "2026.8.1201",
                List.of(
                        new RegistryRepository("cnb-curated", 1, null, "CNB_MAVEN_REPO_URL", true,
                                "CI_ENV_ONLY"),
                        new RegistryRepository("aliyun-public", 2, "https://maven.aliyun.com/repository/public", null, true),
                        new RegistryRepository("maven-central", 3, "https://repo.maven.apache.org/maven2", null, true)),
                drivers);
    }

    private static List<RegistryDriver> bundled() {
        return List.of(
                bundled("mysql", "JDBC", "MYSQL", "com.mysql.Driver"),
                bundled("postgresql", "JDBC", "POSTGRESQL", "org.postgresql.Driver"),
                bundled("sqlserver", "JDBC", "SQLSERVER", "com.microsoft.Driver"),
                bundled("oracle", "JDBC", "ORACLE", "oracle.Driver"),
                bundled("mariadb", "JDBC", "MARIADB", "org.mariadb.Driver"),
                bundled("sqlite", "JDBC", "SQLITE", "org.sqlite.Driver"),
                bundled("clickhouse", "JDBC", "CLICKHOUSE", "com.clickhouse.Driver"),
                bundled("tdengine", "JDBC", "TDENGINE", "com.taosdata.Driver"),
                bundled("redis", "NATIVE", "REDIS", ""),
                bundled("kafka", "NATIVE", "KAFKA", ""),
                bundled("mongodb-native", "NATIVE", "MONGODB_NATIVE", ""),
                bundled("zookeeper", "NATIVE", "ZOOKEEPER", ""),
                bundled("rabbitmq", "NATIVE", "RABBITMQ", ""),
                bundled("rocketmq", "NATIVE", "ROCKETMQ", ""),
                bundled("pulsar", "NATIVE", "PULSAR", ""),
                bundled("qdrant", "NATIVE", "QDRANT", ""),
                bundled("milvus", "NATIVE", "MILVUS", ""),
                bundled("weaviate", "NATIVE", "WEAVIATE", ""),
                bundled("chroma", "NATIVE", "CHROMA", ""));
    }

    private static RegistryDriver bundled(String id, String kind, String dbType, String driverClass) {
        String sampleUrl = "JDBC".equals(kind) ? "jdbc:" + id + "://127.0.0.1/test" : "";
        return new RegistryDriver(id, id, "BUNDLED", kind, sampleUrl, List.of(), driverClass,
                List.of(dbType), List.of(), List.of("example:" + id), null);
    }

    private static ArtifactSet set(String id, String group, String artifact, String version) {
        Gavec gavec = new Gavec(group, artifact, version, "jar", "");
        return new ArtifactSet(id, true, gavec, List.of(locked(gavec)));
    }

    private static LockedArtifact athenaVendorDirect() {
        Gavec gavec = new Gavec("com.magicsqlai.curated.vendor.amazon.athena",
                "athena-jdbc-with-dependencies", "3.7.0", "jar", "");
        CuratedLicenseReview review = new CuratedLicenseReview("Apache-2.0", "APPROVED", true,
                List.of("https://licenses.example.invalid/athena"));
        return new LockedArtifact(gavec, 33_048_720L,
                "e1f950986dd0265321d14ffd89af8fe5276e9e4bde7b396e0f77dce788f3550a",
                "https://downloads.athena.us-east-1.amazonaws.com/drivers/JDBC/3.7.0/"
                        + "athena-jdbc-3.7.0-with-dependencies.jar",
                review, ArtifactSourceType.VENDOR_DIRECT);
    }

    private static LockedArtifact locked(Gavec gavec) {
        CuratedLicenseReview review = new CuratedLicenseReview("MIT", "APPROVED", true,
                List.of("https://licenses.example.invalid/review"));
        return new LockedArtifact(gavec, 1, "0".repeat(64),
                "https://repo.maven.apache.org/maven2/" + gavec.groupId().replace('.', '/') + "/"
                        + gavec.artifactId() + "/" + gavec.version() + "/" + gavec.artifactId() + "-"
                        + gavec.version() + "." + gavec.extension(),
                review);
    }
}
