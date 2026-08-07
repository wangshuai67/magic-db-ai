package com.magicsqlai.importtask.service;

import com.magicsqlai.importtask.dto.ImportTaskCreateDTO;
import com.magicsqlai.importtask.dto.ImportTaskUploadDTO;
import com.magicsqlai.importtask.vo.ImportTaskVO;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

public interface ImportTaskService {
    ImportTaskVO createTask(ImportTaskCreateDTO request);
    ImportTaskVO uploadTask(MultipartFile file, ImportTaskUploadDTO request);
    List<ImportTaskVO> listTasks(Long dataSourceId, Integer limit);
    ImportTaskVO getTask(String taskId);
    ImportTaskVO cancelTask(String taskId);
    ImportTaskVO retryFailedBatches(String taskId);
}
