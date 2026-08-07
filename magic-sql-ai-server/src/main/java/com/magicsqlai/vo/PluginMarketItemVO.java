package com.magicsqlai.vo;

import lombok.Data;

@Data
public class PluginMarketItemVO {
    private String pluginKey;
    private String name;
    private String version;
    private String description;
    private String author;
    private String category;
    private String iconName;
    private String entryType;
    private String entryRef;
    private String downloadUrl;
    private String checksumSha256;
    private Boolean installed;
    private Long installedPluginId;
    private String installedStatus;
}
