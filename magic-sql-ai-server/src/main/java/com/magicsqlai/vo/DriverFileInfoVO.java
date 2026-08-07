package com.magicsqlai.vo;

import lombok.Data;

@Data
public class DriverFileInfoVO {
    private String name;
    private String path;
    private String size;
    private String sha256;
    private String type;
}
