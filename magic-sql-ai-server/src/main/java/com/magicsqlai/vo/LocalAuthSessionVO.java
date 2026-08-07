package com.magicsqlai.vo;

import lombok.Data;

@Data
public class LocalAuthSessionVO {
    private LocalUserVO user;
    private LocalWorkspaceVO workspace;
}
