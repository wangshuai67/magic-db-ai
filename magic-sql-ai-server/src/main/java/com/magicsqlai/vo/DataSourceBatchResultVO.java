package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class DataSourceBatchResultVO {

    private int total;
    private int success;
    private int failed;
    private List<DataSourceBatchItemVO> items;

    public static DataSourceBatchResultVO of(List<DataSourceBatchItemVO> items) {
        DataSourceBatchResultVO result = new DataSourceBatchResultVO();
        result.setItems(List.copyOf(items));
        result.setTotal(items.size());
        result.setSuccess((int) items.stream().filter(item -> Boolean.TRUE.equals(item.getSuccess())).count());
        result.setFailed(result.getTotal() - result.getSuccess());
        return result;
    }
}
