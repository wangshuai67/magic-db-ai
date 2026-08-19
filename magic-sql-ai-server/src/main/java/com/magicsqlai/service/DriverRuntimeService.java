package com.magicsqlai.service;

import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.vo.DriverFileInfoVO;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

public interface DriverRuntimeService {
    DriverLibrary installLibrary(DriverDescriptor descriptor, DriverLibrary library);

    DriverLibrary installLibraryForTask(DriverDescriptor descriptor, DriverLibrary library,
                                        DriverDownloadTaskProgressListener listener);

    DriverLibrary storeUploadedJar(DriverDescriptor descriptor, MultipartFile file, int sortOrder);

    List<String> findDriverClasses(DriverDescriptor descriptor, List<DriverLibrary> libraries);

    ClassLoader getDriverClassLoader(String dbType, String driverClass);

    ClassLoader getDriverClassLoader(String driverKey, String dbType, String driverClass);

    void deleteLibraryFiles(DriverLibrary library);

    void deleteLibraryFilesAfterCommit(DriverLibrary library);

    void invalidate(String driverKey);

    List<DriverFileInfoVO> readFiles(DriverLibrary library);
}
