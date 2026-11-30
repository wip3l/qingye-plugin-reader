cmake_minimum_required(VERSION 3.5.0)
project(entry_native)

# 听书字幕：本地音频解码成 16 kHz 单声道 PCM，供字幕 Worker 做语音识别。
add_library(subtitle_audio SHARED subtitle_audio.cpp)
target_compile_features(subtitle_audio PRIVATE cxx_std_17)
target_compile_options(subtitle_audio PRIVATE -O2 -Wall -Wextra)
target_link_libraries(subtitle_audio PUBLIC
    libace_napi.z.so
    libnative_media_codecbase.so
    libnative_media_core.so
    libnative_media_acodec.so
    libnative_media_avdemuxer.so
    libnative_media_avsource.so)

# 仿真翻页：EGL + OpenGL ES 3 在 XComponent 上画卷页。
add_library(page_curl SHARED page_curl.cpp)
target_compile_features(page_curl PRIVATE cxx_std_17)
target_compile_options(page_curl PRIVATE -O2 -Wall -Wextra)
target_link_libraries(page_curl PUBLIC
    libace_napi.z.so
    libEGL.so
    libGLESv3.so
    libhilog_ndk.z.so
    libnative_window.so
    libpixelmap.so)

# CENC 加密 MP4/M4A 媒体：在原生后台线程按 1 MiB 滑动窗口原位解密，避免阻塞主线程。
add_library(mp4_cenc SHARED mp4_cenc.cpp)
target_compile_features(mp4_cenc PRIVATE cxx_std_17)
target_compile_options(mp4_cenc PRIVATE -O3 -Wall -Wextra)
target_link_libraries(mp4_cenc PUBLIC
    libace_napi.z.so)
