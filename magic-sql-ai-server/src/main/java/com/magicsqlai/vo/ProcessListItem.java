package com.magicsqlai.vo;

import lombok.Data;

@Data
public class ProcessListItem {
    private String id;
    private String user;
    private String host;
    private String db;
    private String command;
    private String time;
    private String state;
    private String info;
}
