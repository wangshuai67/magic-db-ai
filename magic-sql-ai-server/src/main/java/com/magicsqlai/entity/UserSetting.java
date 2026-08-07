package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("user_settings")
public class UserSetting {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String settingKey;

    private String settingJson;

    private LocalDateTime createTime;

    private LocalDateTime updateTime;
}
