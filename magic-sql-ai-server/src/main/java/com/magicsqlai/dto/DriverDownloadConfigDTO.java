package com.magicsqlai.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class DriverDownloadConfigDTO {

    private Mode mode;

    @JsonInclude(JsonInclude.Include.ALWAYS)
    private String customUrl;
    private List<String> resolvedRepositories;
    private String storageDirectory;

    public enum Mode {
        CHINA,
        INTERNATIONAL,
        CUSTOM
    }
}
