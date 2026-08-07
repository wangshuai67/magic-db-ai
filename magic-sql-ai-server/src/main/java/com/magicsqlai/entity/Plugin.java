package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("plugin")
public class Plugin {
    @TableId(type = IdType.AUTO)
    private Long id;
    private String pluginKey;
    private String name;
    private String version;
    private String description;
    private String author;
    private String category;
    private String entryClass;
    private String jarPath;
    private String status;
    private Long installedBy;
    private LocalDateTime installTime;
    private LocalDateTime updateTime;
}
