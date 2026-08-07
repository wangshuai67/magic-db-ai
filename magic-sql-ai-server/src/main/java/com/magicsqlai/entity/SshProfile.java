package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * SSH 隧道配置实体（可复用，供数据源通过 ssh_profile_id 引用）
 */
@Data
@TableName("ssh_profile")
public class SshProfile {

    @TableId(type = IdType.AUTO)
    private Long id;

    /**
     * 配置名称
     */
    private String name;

    /**
     * SSH 主机
     */
    private String host;

    /**
     * SSH 端口
     */
    private Integer port;

    /**
     * SSH 用户名
     */
    private String username;

    /**
     * 认证方式: PASSWORD/PRIVATE_KEY
     */
    private String authType;

    /**
     * SSH 密码(加密存储)
     */
    private String password;

    /**
     * SSH 私钥内容(加密存储)
     */
    private String privateKey;

    /**
     * 私钥口令(加密存储)
     */
    private String passphrase;

    /**
     * 连接超时(秒)
     */
    private Integer timeout;

    @TableLogic
    private Integer deleted;

    /**
     * 创建时间
     */
    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createTime;

    /**
     * 更新时间
     */
    @TableField(fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updateTime;
}
