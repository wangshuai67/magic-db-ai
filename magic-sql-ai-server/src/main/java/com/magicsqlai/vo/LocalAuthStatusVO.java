package com.magicsqlai.vo;

import lombok.Data;

@Data
public class LocalAuthStatusVO {
    private boolean initialized;
    private boolean hasPassword;
    private String username;
    private String displayName;
    private LocalWorkspaceVO workspace;
}
