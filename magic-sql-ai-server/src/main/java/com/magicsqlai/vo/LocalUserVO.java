package com.magicsqlai.vo;

import lombok.Data;

@Data
public class LocalUserVO {
    private Long id;
    private Long tenantId;
    private String username;
    private String displayName;
    private String email;
    private String avatar;
    private String role;
    private boolean hasPassword;
}
