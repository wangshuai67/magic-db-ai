package com.magicsqlai.vo;

import lombok.Data;

@Data
public class PluginToolVO {
    private String id;
    private String pluginKey;
    private String name;
    private String description;
    private String iconName;
    private String category;
    private String status;
    private String launchType;
    private String route;
    private String dialogKey;
    private String embeddedKey;
    private String entryType;
    private String entryRef;
    private String remoteUrl;
    private String installedStatus;
}
