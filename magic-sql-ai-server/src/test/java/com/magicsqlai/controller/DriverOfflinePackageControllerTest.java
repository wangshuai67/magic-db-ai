package com.magicsqlai.controller;

import com.magicsqlai.driver.offline.DriverOfflinePackageService;
import com.magicsqlai.vo.DriverLibraryVO;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DriverOfflinePackageControllerTest {

    @Test
    void exposesMultipartOfflinePackageContractAndReturnsLibraryResult() throws Exception {
        DriverOfflinePackageService service = mock(DriverOfflinePackageService.class);
        DriverLibraryVO library = new DriverLibraryVO();
        library.setId(42L);
        library.setType("maven");
        library.setStatus("installed");
        when(service.importPackage(org.mockito.ArgumentMatchers.eq("iotdb"),
                org.mockito.ArgumentMatchers.eq(1), org.mockito.ArgumentMatchers.any())).thenReturn(library);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new DriverOfflinePackageController(service)).build();
        MockMultipartFile file = new MockMultipartFile(
                "file", "iotdb-offline.zip", "application/zip", "zip".getBytes());

        mockMvc.perform(multipart("/api/drivers/iotdb/libraries/1/offline-package").file(file))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.id").value(42))
                .andExpect(jsonPath("$.data.type").value("maven"))
                .andExpect(jsonPath("$.data.status").value("installed"));

        verify(service).importPackage(org.mockito.ArgumentMatchers.eq("iotdb"),
                org.mockito.ArgumentMatchers.eq(1), org.mockito.ArgumentMatchers.same(file));
    }
}
