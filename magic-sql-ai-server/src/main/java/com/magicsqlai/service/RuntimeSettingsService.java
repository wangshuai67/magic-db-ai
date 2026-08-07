package com.magicsqlai.service;

import com.magicsqlai.vo.RuntimeSettingsResponseVO;
import com.magicsqlai.vo.RuntimeSettingsVO;

public interface RuntimeSettingsService {
    RuntimeSettingsResponseVO getSettings();

    RuntimeSettingsResponseVO saveSettings(RuntimeSettingsVO settings);
}
