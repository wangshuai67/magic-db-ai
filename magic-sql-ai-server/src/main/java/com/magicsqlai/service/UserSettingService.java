package com.magicsqlai.service;

public interface UserSettingService {

    String get(String key);

    void save(String key, String json);
}
