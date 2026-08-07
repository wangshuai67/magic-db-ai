package com.magicsqlai.service;

import com.magicsqlai.dto.DriverDTO;
import com.magicsqlai.vo.DriverLibraryVO;
import com.magicsqlai.vo.DriverVO;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

public interface DriverCenterService {
    List<DriverVO> list(boolean includeDisabled);
    DriverVO get(String driverKey);
    DriverVO create(DriverDTO dto);
    DriverVO update(String driverKey, DriverDTO dto);
    DriverVO copy(String driverKey);
    void disable(String driverKey);
    void restore(String driverKey);
    DriverVO resetToDefault(String driverKey);
    String resolveDriverKey(String requestedDriverKey, String dbType, String driverClass);
    List<String> findDriverClasses(String driverKey);
    DriverLibraryVO installLibrary(String driverKey, int libraryIndex);
    DriverLibraryVO uploadLibrary(String driverKey, MultipartFile file);
    void removeLibrary(String driverKey, int libraryIndex);
}
