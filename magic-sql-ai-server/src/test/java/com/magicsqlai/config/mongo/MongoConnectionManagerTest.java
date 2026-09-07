package com.magicsqlai.config.mongo;

import com.magicsqlai.entity.DataSource;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class MongoConnectionManagerTest {

    private final MongoConnectionManager manager = new MongoConnectionManager();

    @Test
    void resolvesCanonicalAuthDatabaseBeforeLegacyCompatibilityProperty() {
        DataSource config = new DataSource();
        config.setProperties("{\"authDatabase\":\"canonical\",\"authenticationDatabase\":\"legacy\"}");

        assertEquals("canonical", manager.resolveAuthDatabase(config));
    }

    @Test
    void acceptsLegacyAuthenticationDatabaseAndDefaultsMalformedProperties() {
        DataSource config = new DataSource();
        config.setProperties("{\"authenticationDatabase\":\"legacy-auth\"}");
        assertEquals("legacy-auth", manager.resolveAuthDatabase(config));

        config.setProperties("not-json");
        assertEquals("admin", manager.resolveAuthDatabase(config));

        config.setProperties(null);
        assertEquals("admin", manager.resolveAuthDatabase(config));
    }
}
