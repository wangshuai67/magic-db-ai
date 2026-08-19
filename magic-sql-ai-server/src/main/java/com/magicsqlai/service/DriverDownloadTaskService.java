package com.magicsqlai.service;

import com.magicsqlai.vo.DriverDownloadTaskVO;

import java.util.List;

public interface DriverDownloadTaskService {

    DriverDownloadTaskVO createTask(String driverKey, int libraryIndex);

    DriverDownloadTaskVO getTask(String taskId);

    DriverDownloadTaskVO cancelTask(String taskId);

    DriverDownloadTaskVO retryTask(String taskId);

    List<DriverDownloadTaskVO> listTasks(String driverKey, int limit);
}