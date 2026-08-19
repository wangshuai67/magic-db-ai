package com.magicsqlai.mapper;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;

@SpringBootTest(properties = "spring.main.lazy-initialization=true")
@ActiveProfiles("test")
@Transactional
class DataSourceMapperDriverKeyBackfillTest {

    @Autowired
    private DataSourceMapper dataSourceMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void backfillsOnlyLiveBlankKeysWithMatchingNormalizedDbType() {
        String prefix = "driver-backfill-" + UUID.randomUUID();
        insert(prefix + "-null", "CUSTOM_DRIVER", null, 0);
        insert(prefix + "-blank", "custom_driver", "  ", 0);
        insert(prefix + "-hyphen", "custom-driver", "", 0);
        insert(prefix + "-explicit", "CUSTOM_DRIVER", "other-driver", 0);
        insert(prefix + "-other", "OTHER_DB", null, 0);
        insert(prefix + "-deleted", "CUSTOM_DRIVER", null, 1);

        int updated = dataSourceMapper.backfillLegacyDriverKey(
                "custom-driver", "CUSTOM_DRIVER");

        assertEquals(3, updated);
        assertEquals("custom-driver", driverKey(prefix + "-null"));
        assertEquals("custom-driver", driverKey(prefix + "-blank"));
        assertEquals("custom-driver", driverKey(prefix + "-hyphen"));
        assertEquals("other-driver", driverKey(prefix + "-explicit"));
        assertEquals(null, driverKey(prefix + "-other"));
        assertEquals(null, driverKey(prefix + "-deleted"));
    }

    private void insert(String name, String dbType, String driverKey, int deleted) {
        jdbcTemplate.update(
                "INSERT INTO data_source(name, db_type, driver_key, deleted) VALUES (?, ?, ?, ?)",
                name, dbType, driverKey, deleted);
    }

    private String driverKey(String name) {
        return jdbcTemplate.queryForObject(
                "SELECT driver_key FROM data_source WHERE name = ?",
                String.class,
                name);
    }
}
