package com.magicsqlai.vo;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class DataSourceBatchItemVO {

    private Long id;
    private String name;
    private Boolean success;
    private String message;
}
