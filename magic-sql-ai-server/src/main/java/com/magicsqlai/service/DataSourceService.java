package com.magicsqlai.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.vo.DataSourceVO;

import java.util.List;

public interface DataSourceService extends IService<DataSource> {

    /**
     * 创建数据源
     */
    DataSourceVO create(DataSourceDTO dto);

    /**
     * 更新数据源
     */
    DataSourceVO update(Long id, DataSourceDTO dto);

    /**
     * 删除数据源
     */
    void delete(Long id);

    /**
     * 获取详情
     */
    DataSourceVO getDetail(Long id);

    /**
     * 获取列表
     */
    List<DataSourceVO> listAll();

    /**
     * 测试连接
     */
    boolean testConnection(Long id);

    /**
     * 测试连接（不保存）
     */
    boolean testConnection(DataSourceDTO dto);
}
