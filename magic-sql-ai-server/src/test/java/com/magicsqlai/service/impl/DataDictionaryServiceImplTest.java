package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * DataDictionaryServiceImpl 单元测试。
 * 验证 Markdown 单元格转义:| 会被当列分隔符、换行会拆散整行,
 * 例如注释 "0=待付款|1=已付款" 不转义会撑乱表格。
 */
class DataDictionaryServiceImplTest {

    private final DataDictionaryServiceImpl service = new DataDictionaryServiceImpl(null, null);

    @Test
    void escMd_escapesPipe_soCellStaysInOneColumn() {
        assertEquals("0=待付款\\|1=已付款", service.escMd("0=待付款|1=已付款"));
    }

    @Test
    void escMd_replacesNewlinesWithSpace_soRowNotSplit() {
        assertEquals("line1 line2", service.escMd("line1\nline2"));
        assertEquals("a b", service.escMd("a\r\nb"));
        assertEquals("a b", service.escMd("a\rb"));
    }

    @Test
    void escMd_escapesBackslashFirst_noDoubleEscape() {
        assertEquals("a\\\\b", service.escMd("a\\b"));
    }

    @Test
    void escMd_nullBecomesEmpty_plainTextUnchanged() {
        assertEquals("", service.escMd(null));
        assertEquals("orders", service.escMd("orders"));
    }
}
