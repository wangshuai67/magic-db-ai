package com.magicsqlai.service;

import java.util.Map;

public interface SqlSafetySettingsService {

    Map<String, Object> current();

    void update(Map<String, Boolean> body);
}
