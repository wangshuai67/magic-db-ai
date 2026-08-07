package com.magicsqlai.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Data
@Component
@ConfigurationProperties(prefix = "datasource.pool")
public class DruidPoolConfig {

    private int initialSize = 0;
    private int minIdle = 0;
    private int maxActive = 10;
    private int maxWait = 10000;
    private int connectionErrorRetryAttempts = 2;
    private int timeBetweenConnectErrorMillis = 30000;
    private int validationQueryTimeout = 3;
}
