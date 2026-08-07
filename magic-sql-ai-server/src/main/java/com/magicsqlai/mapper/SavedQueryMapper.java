package com.magicsqlai.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.magicsqlai.entity.SavedQuery;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface SavedQueryMapper extends BaseMapper<SavedQuery> {
}
