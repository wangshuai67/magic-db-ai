package com.magicsqlai.service;

import com.magicsqlai.dto.DriverDownloadConfigDTO;

import java.util.List;

public interface DriverDownloadConfigService {

    DriverDownloadConfigDTO getConfig();

    DriverDownloadConfigDTO saveConfig(DriverDownloadConfigDTO config);

    List<Repository> resolvedRepositories();

    record Repository(String id, String url) {
    }
}
