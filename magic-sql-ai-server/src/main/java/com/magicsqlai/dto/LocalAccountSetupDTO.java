package com.magicsqlai.dto;

import lombok.Data;

@Data
public class LocalAccountSetupDTO {
    private String username;
    private String password;
    private String displayName;
    private String workspaceName;
}
