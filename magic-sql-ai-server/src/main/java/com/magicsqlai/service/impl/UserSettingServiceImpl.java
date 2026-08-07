package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.UserSetting;
import com.magicsqlai.mapper.UserSettingMapper;
import com.magicsqlai.service.UserSettingService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class UserSettingServiceImpl implements UserSettingService {

    private static final int MAX_JSON_BYTES = 64 * 1024;
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final UserSettingMapper userSettingMapper;

    @Override
    public String get(String key) {
        UserSetting setting = userSettingMapper.selectOne(
                new LambdaQueryWrapper<UserSetting>().eq(UserSetting::getSettingKey, key)
        );
        return setting != null ? setting.getSettingJson() : "{}";
    }

    @Override
    public void save(String key, String json) {
        validate(json);
        UserSetting existing = userSettingMapper.selectOne(
                new LambdaQueryWrapper<UserSetting>().eq(UserSetting::getSettingKey, key)
        );
        if (existing != null) {
            existing.setSettingJson(json);
            userSettingMapper.updateById(existing);
        } else {
            UserSetting s = new UserSetting();
            s.setSettingKey(key);
            s.setSettingJson(json);
            userSettingMapper.insert(s);
        }
    }

    private void validate(String json) {
        if (json == null || json.isEmpty()) {
            throw new IllegalArgumentException("settings payload is empty");
        }
        if (json.getBytes().length > MAX_JSON_BYTES) {
            throw new IllegalArgumentException("settings payload exceeds 64KB");
        }
        try {
            MAPPER.readTree(json);
        } catch (Exception e) {
            throw new IllegalArgumentException("settings payload is not valid JSON: " + e.getMessage());
        }
    }
}
