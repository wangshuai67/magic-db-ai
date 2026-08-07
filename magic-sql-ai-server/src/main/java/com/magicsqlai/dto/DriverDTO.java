package com.magicsqlai.dto;

import com.magicsqlai.vo.DriverLibraryVO;
import jakarta.validation.constraints.NotBlank;
import lombok.Data;

import java.util.List;
import java.util.Map;

@Data
public class DriverDTO {
    private String id;

    @NotBlank(message = "驱动名称不能为空")
    private String name;

    private String description;
    private String category;

    @NotBlank(message = "驱动类名不能为空")
    private String driverClass;

    private String sampleUrl;
    private Integer defaultPort;
    private String defaultDatabase;
    private String defaultUser;
    private String webUrl;
    private String icon;
    private Boolean embedded;
    private Boolean promoted;
    private Boolean custom;
    private List<DriverLibraryVO> libraries;
    private Map<String, String> connectionProperties;
    private String providerId;
    private Boolean anonymousAccess;
    private Boolean allowsEmptyPassword;
    private Boolean propagateDriverProperties;
    private Boolean threadSafe;
    private Boolean instantiable;
    private Boolean disabled;
    private Map<String, String> driverParameters;
}
