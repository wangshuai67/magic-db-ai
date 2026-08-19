package com.magicsqlai.vector.service;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.vector.dto.VectorCollectionRequest;
import com.magicsqlai.vector.dto.VectorQueryRequest;
import com.magicsqlai.vector.vo.VectorCollectionVO;
import com.magicsqlai.vo.NoSqlResultVO;

import java.util.List;

/**
 * 向量库（第一期：Qdrant）产品能力
 */
public interface VectorService {

    boolean testConnection(Long dataSourceId);

    boolean testConnection(DataSourceDTO dto);

    List<VectorCollectionVO> collections(Long dataSourceId);

    VectorCollectionVO collectionDetail(VectorCollectionRequest request);

    NoSqlResultVO query(VectorQueryRequest request);
}
