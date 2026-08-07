package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;
import java.util.Map;

@Data
public class ServerStatusVO {
    private String dbType;
    private String host;
    private Integer port;
    private String uptime;
    private List<MetricItem> metrics;

    @Data
    public static class MetricItem {
        private String key;
        private String label;
        private String value;
        private String unit;
    }
}
