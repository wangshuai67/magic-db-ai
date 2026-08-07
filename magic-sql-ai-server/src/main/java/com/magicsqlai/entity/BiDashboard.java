package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * BI 仪表盘（TASK-040）。
 *
 * <p>看板只持久化"部件定义 + 布局"，不落结果数据：数据每次打开看板时按部件里的
 * SQL 重新执行。这样看板永远反映当前库状态，也避免把大结果集塞进 H2。
 */
@Data
@TableName("bi_dashboard")
public class BiDashboard {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;
    private String description;

    /**
     * 部件与布局的 JSON 数组，结构见 {@code BiDashboardWidget}。
     * 存为字符串而非结构化列：部件字段会随图表能力演进，JSON 免去反复改表。
     */
    private String layout;

    @TableLogic
    private Integer deleted;
    private LocalDateTime createTime;
    private LocalDateTime updateTime;
}
