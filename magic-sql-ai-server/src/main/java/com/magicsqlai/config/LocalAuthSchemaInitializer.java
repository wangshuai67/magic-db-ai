package com.magicsqlai.config;

import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Lazy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 建 tenant/sys_user 表。桌面端就绪探测会轮询 /api/users/bootstrap（依赖 sys_user 表），
 * 因此即使全局开启懒加载，也必须饿汉初始化，否则表未建 → bootstrap 报错 → 应用无法就绪。
 */
@Slf4j
@Lazy(false)
@Component
@RequiredArgsConstructor
public class LocalAuthSchemaInitializer {

    private final JdbcTemplate jdbcTemplate;

    @PostConstruct
    public void initialize() {
        jdbcTemplate.execute("""
                CREATE TABLE IF NOT EXISTS tenant (
                    id BIGINT AUTO_INCREMENT PRIMARY KEY,
                    name VARCHAR(100) NOT NULL,
                    type VARCHAR(20) DEFAULT 'local',
                    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbcTemplate.execute("""
                CREATE TABLE IF NOT EXISTS sys_user (
                    id BIGINT AUTO_INCREMENT PRIMARY KEY,
                    tenant_id BIGINT,
                    username VARCHAR(100) NOT NULL UNIQUE,
                    password VARCHAR(500),
                    nickname VARCHAR(100),
                    email VARCHAR(200),
                    avatar VARCHAR(500),
                    role VARCHAR(20) DEFAULT 'USER',
                    status TINYINT DEFAULT 1,
                    last_login_time TIMESTAMP,
                    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbcTemplate.execute("ALTER TABLE sys_user ADD COLUMN IF NOT EXISTS tenant_id BIGINT");
        jdbcTemplate.execute("ALTER TABLE sys_user ALTER COLUMN password VARCHAR(500)");
        jdbcTemplate.execute("ALTER TABLE sys_user ALTER COLUMN password DROP NOT NULL");
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_sys_user_tenant ON sys_user(tenant_id)");
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_tenant_type ON tenant(type)");
        log.info("[auth] local auth schema initialized");
    }
}
