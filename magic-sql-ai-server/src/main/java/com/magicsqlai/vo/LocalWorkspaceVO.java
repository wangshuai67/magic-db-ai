package com.magicsqlai.vo;

import lombok.Data;

@Data
public class LocalWorkspaceVO {
    private Long id;
    private String name;
    private String type;
    private Integer memberCount;
}
