package com.magicsqlai.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 强类型数据库对象信息。
 * <p>
 * 与旧的 {@code List<String>} 对象名清单并存：旧接口（{@code /metadata/functions}、
 * {@code /metadata/procedures}）保持不变，本 VO 只服务于新的 {@code /metadata/objects}。
 * <p>
 * 字段语义遵循「诚实降级」：数据库无法提供的信息一律为 {@code null}，
 * 不猜测、不用默认值伪装成真实元数据。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class DbObjectInfoVO {

    /** 对象名（Oracle 为 OBJECT_NAME，SQL Server 为 sys.objects.name） */
    private String name;

    /**
     * 归一化后的对象类型：
     * {@code function} / {@code procedure} / {@code package} / {@code package_body}
     * / {@code trigger} / {@code view} / {@code table}。
     * Oracle 的 {@code PACKAGE BODY} 归一化为 {@code package_body}。
     */
    private String objectType;

    /** 对象实际所属 schema / owner（数据库返回值，不是请求入参） */
    private String schemaName;

    /**
     * 对象是否有效。Oracle 由 {@code ALL_OBJECTS.STATUS} 得出；
     * 数据库不提供该信息时为 {@code null}（未知），不默认 true。
     */
    private Boolean valid;

    /** 原生类型标识（Oracle OBJECT_TYPE 原文 / SQL Server sys.objects.type，如 PC、FS） */
    private String signature;

    /** 对象注释（SQL Server 取 MS_Description 扩展属性；不可得时为 null） */
    private String comment;

    /** 创建时间（ISO-8601 字符串；不可得时为 null） */
    private String createdAt;

    /** 最后修改时间（ISO-8601 字符串；不可得时为 null） */
    private String updatedAt;

    /** 所属 Package 名（Package 成员才有值，P0-A 阶段恒为 null） */
    private String packageName;

    /** Oracle 重载序号（无重载为 null） */
    private String overload;

    /** Oracle 子程序 ID（非 Package 成员为 null） */
    private Integer subprogramId;

    /**
     * 源码是否可编辑。
     * SQL Server CLR 对象（PC/FS/FT）源码不在 {@code sys.sql_modules} 中，为 false；
     * 无法判断时为 {@code null}。
     */
    private Boolean editable;
}
