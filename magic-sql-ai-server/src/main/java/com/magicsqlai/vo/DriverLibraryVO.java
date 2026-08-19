package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class DriverLibraryVO {
    private Long id;
    private String name;
    private String type;
    private String version;
    private String size;
    private String status;
    private String path;
    private String mavenCoords;
    private String artifactSetId;
    private String installKey;
    private List<DriverFileInfoVO> files;
}
