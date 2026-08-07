package com.magicsqlai.vo;

import lombok.Data;

@Data
public class RuntimeSettingsResponseVO {
    private RuntimeSettingsVO settings;
    private RuntimeSettingsVO activeSettings;
    private RuntimeSystemMemoryVO system;
    private RuntimeJvmMemoryVO jvm;
}
