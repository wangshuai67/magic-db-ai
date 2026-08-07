package com.magicsqlai.dto;

import lombok.Data;

@Data
public class LocalPasswordUpdateDTO {
    private String currentPassword;
    private String password;
}
