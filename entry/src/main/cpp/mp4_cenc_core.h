// ISO/IEC 23001-7 (CENC / AES-128-CTR) MP4 / fMP4 原位解密核心。
// 零外部加密库依赖，使用 32-bit T-Table AES-128-CTR 与 1 MiB 滑动窗口文件读写：
// 15 MB 级加密视频约数十毫秒完成，峰值内存约 1.5 MiB，不阻塞 UI 主线程。
#pragma once

#include <algorithm>
#include <array>
#include <cerrno>
#include <cstdint>
#include <cstring>
#include <fcntl.h>
#include <stdexcept>
#include <string>
#include <sys/stat.h>
#include <unistd.h>
#include <unordered_map>
#include <utility>
#include <vector>

namespace mp4cenc {

struct DecryptResult {
    bool decrypted = false;
    uint32_t trackCount = 0;
    uint32_t sampleCount = 0;
};

constexpr uint32_t FourCC(const char (&s)[5])
{
    return (static_cast<uint32_t>(static_cast<uint8_t>(s[0])) << 24) |
           (static_cast<uint32_t>(static_cast<uint8_t>(s[1])) << 16) |
           (static_cast<uint32_t>(static_cast<uint8_t>(s[2])) << 8) |
           static_cast<uint32_t>(static_cast<uint8_t>(s[3]));
}

inline std::string FourCCToString(uint32_t code)
{
    char buf[4] = {
        static_cast<char>((code >> 24) & 0xffu),
        static_cast<char>((code >> 16) & 0xffu),
        static_cast<char>((code >> 8) & 0xffu),
        static_cast<char>(code & 0xffu),
    };
    return std::string(buf, 4);
}

/* ==================== 32-bit T-Table AES-128 ==================== */

constexpr uint8_t kAesS[256] = {
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
};

struct AesTables {
    uint32_t te0[256];
    uint32_t te1[256];
    uint32_t te2[256];
    uint32_t te3[256];

    AesTables()
    {
        for (int i = 0; i < 256; ++i) {
            const uint32_t s = kAesS[i];
            const uint32_t s2 = ((s << 1) ^ ((s & 0x80u) ? 0x1bu : 0u)) & 0xffu;
            const uint32_t s3 = s2 ^ s;
            const uint32_t te = (s2 << 24) | (s << 16) | (s << 8) | s3;
            te0[i] = te;
            te1[i] = (te >> 8) | (te << 24);
            te2[i] = (te >> 16) | (te << 16);
            te3[i] = (te >> 24) | (te << 8);
        }
    }
};

inline const AesTables &GetAesTables()
{
    static const AesTables kTables;
    return kTables;
}

class Aes128CtrStream {
public:
    explicit Aes128CtrStream(const std::array<uint8_t, 16> &key)
        : tables_(GetAesTables())
    {
        for (int i = 0; i < 4; ++i) {
            ek_[i] = (static_cast<uint32_t>(key[i * 4]) << 24) |
                     (static_cast<uint32_t>(key[i * 4 + 1]) << 16) |
                     (static_cast<uint32_t>(key[i * 4 + 2]) << 8) |
                     static_cast<uint32_t>(key[i * 4 + 3]);
        }
        uint32_t rcon = 1;
        for (int i = 4; i < 44; ++i) {
            uint32_t t = ek_[i - 1];
            if ((i & 3) == 0) {
                t = ((static_cast<uint32_t>(kAesS[(t >> 16) & 0xffu]) ^ rcon) << 24) |
                    (static_cast<uint32_t>(kAesS[(t >> 8) & 0xffu]) << 16) |
                    (static_cast<uint32_t>(kAesS[t & 0xffu]) << 8) |
                    static_cast<uint32_t>(kAesS[(t >> 24) & 0xffu]);
                rcon = ((rcon << 1) ^ ((rcon & 0x80u) ? 0x1bu : 0u)) & 0xffu;
            }
            ek_[i] = ek_[i - 4] ^ t;
        }
    }

    void Reset(const uint8_t *iv, size_t ivLen)
    {
        std::memset(counter_, 0, sizeof(counter_));
        const size_t n = ivLen < 16 ? ivLen : 16;
        if (n > 0 && iv != nullptr) {
            std::memcpy(counter_, iv, n);
        }
        ksPos_ = 16;
    }

    void XorInPlace(uint8_t *data, size_t len)
    {
        size_t pos = 0;
        if (ksPos_ < 16 && pos < len) {
            const size_t avail = 16 - ksPos_;
            const size_t take = (len - pos) < avail ? (len - pos) : avail;
            for (size_t i = 0; i < take; ++i) {
                data[pos + i] ^= keystream_[ksPos_ + i];
            }
            pos += take;
            ksPos_ += take;
        }
        while (len - pos >= 16) {
            EncryptBlock(counter_, keystream_);
            IncrementCounter();
            uint64_t d0 = 0;
            uint64_t d1 = 0;
            uint64_t k0 = 0;
            uint64_t k1 = 0;
            std::memcpy(&d0, data + pos, 8);
            std::memcpy(&d1, data + pos + 8, 8);
            std::memcpy(&k0, keystream_, 8);
            std::memcpy(&k1, keystream_ + 8, 8);
            d0 ^= k0;
            d1 ^= k1;
            std::memcpy(data + pos, &d0, 8);
            std::memcpy(data + pos + 8, &d1, 8);
            pos += 16;
        }
        if (pos < len) {
            EncryptBlock(counter_, keystream_);
            IncrementCounter();
            const size_t rem = len - pos;
            for (size_t i = 0; i < rem; ++i) {
                data[pos + i] ^= keystream_[i];
            }
            ksPos_ = rem;
        }
    }

private:
    void IncrementCounter()
    {
        // ISO/IEC 23001-7 §9.2：先递增低 64 位大端计数器，溢出时向高 64 位进位。
        for (int i = 15; i >= 0; --i) {
            const uint8_t next = static_cast<uint8_t>(counter_[i] + 1u);
            counter_[i] = next;
            if (next != 0) break;
        }
    }

    void EncryptBlock(const uint8_t inp[16], uint8_t out[16]) const
    {
        const uint32_t *te0 = tables_.te0;
        const uint32_t *te1 = tables_.te1;
        const uint32_t *te2 = tables_.te2;
        const uint32_t *te3 = tables_.te3;
        const uint32_t *ek = ek_;

        uint32_t s0 = ((static_cast<uint32_t>(inp[0]) << 24) | (static_cast<uint32_t>(inp[1]) << 16) |
                       (static_cast<uint32_t>(inp[2]) << 8) | static_cast<uint32_t>(inp[3])) ^ ek[0];
        uint32_t s1 = ((static_cast<uint32_t>(inp[4]) << 24) | (static_cast<uint32_t>(inp[5]) << 16) |
                       (static_cast<uint32_t>(inp[6]) << 8) | static_cast<uint32_t>(inp[7])) ^ ek[1];
        uint32_t s2 = ((static_cast<uint32_t>(inp[8]) << 24) | (static_cast<uint32_t>(inp[9]) << 16) |
                       (static_cast<uint32_t>(inp[10]) << 8) | static_cast<uint32_t>(inp[11])) ^ ek[2];
        uint32_t s3 = ((static_cast<uint32_t>(inp[12]) << 24) | (static_cast<uint32_t>(inp[13]) << 16) |
                       (static_cast<uint32_t>(inp[14]) << 8) | static_cast<uint32_t>(inp[15])) ^ ek[3];

        int k = 4;
        for (int r = 1; r < 10; ++r) {
            const uint32_t t0 = te0[(s0 >> 24) & 0xffu] ^ te1[(s1 >> 16) & 0xffu] ^
                                te2[(s2 >> 8) & 0xffu] ^ te3[s3 & 0xffu] ^ ek[k++];
            const uint32_t t1 = te0[(s1 >> 24) & 0xffu] ^ te1[(s2 >> 16) & 0xffu] ^
                                te2[(s3 >> 8) & 0xffu] ^ te3[s0 & 0xffu] ^ ek[k++];
            const uint32_t t2 = te0[(s2 >> 24) & 0xffu] ^ te1[(s3 >> 16) & 0xffu] ^
                                te2[(s0 >> 8) & 0xffu] ^ te3[s1 & 0xffu] ^ ek[k++];
            const uint32_t t3 = te0[(s3 >> 24) & 0xffu] ^ te1[(s0 >> 16) & 0xffu] ^
                                te2[(s1 >> 8) & 0xffu] ^ te3[s2 & 0xffu] ^ ek[k++];
            s0 = t0;
            s1 = t1;
            s2 = t2;
            s3 = t3;
        }

        const uint32_t f0 = ((static_cast<uint32_t>(kAesS[(s0 >> 24) & 0xffu]) << 24) |
                             (static_cast<uint32_t>(kAesS[(s1 >> 16) & 0xffu]) << 16) |
                             (static_cast<uint32_t>(kAesS[(s2 >> 8) & 0xffu]) << 8) |
                             static_cast<uint32_t>(kAesS[s3 & 0xffu])) ^ ek[k++];
        const uint32_t f1 = ((static_cast<uint32_t>(kAesS[(s1 >> 24) & 0xffu]) << 24) |
                             (static_cast<uint32_t>(kAesS[(s2 >> 16) & 0xffu]) << 16) |
                             (static_cast<uint32_t>(kAesS[(s3 >> 8) & 0xffu]) << 8) |
                             static_cast<uint32_t>(kAesS[s0 & 0xffu])) ^ ek[k++];
        const uint32_t f2 = ((static_cast<uint32_t>(kAesS[(s2 >> 24) & 0xffu]) << 24) |
                             (static_cast<uint32_t>(kAesS[(s3 >> 16) & 0xffu]) << 16) |
                             (static_cast<uint32_t>(kAesS[(s0 >> 8) & 0xffu]) << 8) |
                             static_cast<uint32_t>(kAesS[s1 & 0xffu])) ^ ek[k++];
        const uint32_t f3 = ((static_cast<uint32_t>(kAesS[(s3 >> 24) & 0xffu]) << 24) |
                             (static_cast<uint32_t>(kAesS[(s0 >> 16) & 0xffu]) << 16) |
                             (static_cast<uint32_t>(kAesS[(s1 >> 8) & 0xffu]) << 8) |
                             static_cast<uint32_t>(kAesS[s2 & 0xffu])) ^ ek[k++];

        out[0] = static_cast<uint8_t>(f0 >> 24); out[1] = static_cast<uint8_t>(f0 >> 16);
        out[2] = static_cast<uint8_t>(f0 >> 8);  out[3] = static_cast<uint8_t>(f0);
        out[4] = static_cast<uint8_t>(f1 >> 24); out[5] = static_cast<uint8_t>(f1 >> 16);
        out[6] = static_cast<uint8_t>(f1 >> 8);  out[7] = static_cast<uint8_t>(f1);
        out[8] = static_cast<uint8_t>(f2 >> 24); out[9] = static_cast<uint8_t>(f2 >> 16);
        out[10] = static_cast<uint8_t>(f2 >> 8); out[11] = static_cast<uint8_t>(f2);
        out[12] = static_cast<uint8_t>(f3 >> 24); out[13] = static_cast<uint8_t>(f3 >> 16);
        out[14] = static_cast<uint8_t>(f3 >> 8);  out[15] = static_cast<uint8_t>(f3);
    }

    const AesTables &tables_;
    uint32_t ek_[44] = {};
    uint8_t counter_[16] = {};
    uint8_t keystream_[16] = {};
    size_t ksPos_ = 16;
};

/* ==================== 存储抽象（内存 / 滑动窗口文件） ==================== */

class ByteStore {
public:
    virtual ~ByteStore() = default;
    virtual uint64_t Size() const = 0;
    virtual void ReadBytes(uint64_t offset, uint8_t *dst, size_t len) = 0;
    virtual void WriteBytes(uint64_t offset, const uint8_t *src, size_t len) = 0;
    virtual void FillZero(uint64_t offset, uint64_t len) = 0;
    virtual void XorRange(uint64_t offset, uint64_t len, Aes128CtrStream &ctr) = 0;
    virtual void Flush() = 0;

    uint8_t ReadU8(uint64_t offset)
    {
        uint8_t v = 0;
        ReadBytes(offset, &v, 1);
        return v;
    }

    uint16_t ReadU16(uint64_t offset)
    {
        uint8_t b[2] = {};
        ReadBytes(offset, b, 2);
        return static_cast<uint16_t>((static_cast<uint16_t>(b[0]) << 8) | static_cast<uint16_t>(b[1]));
    }

    uint32_t ReadU32(uint64_t offset)
    {
        uint8_t b[4] = {};
        ReadBytes(offset, b, 4);
        return (static_cast<uint32_t>(b[0]) << 24) |
               (static_cast<uint32_t>(b[1]) << 16) |
               (static_cast<uint32_t>(b[2]) << 8) |
               static_cast<uint32_t>(b[3]);
    }

    int32_t ReadI32(uint64_t offset)
    {
        return static_cast<int32_t>(ReadU32(offset));
    }

    uint64_t ReadU64(uint64_t offset)
    {
        uint8_t b[8] = {};
        ReadBytes(offset, b, 8);
        return (static_cast<uint64_t>(b[0]) << 56) |
               (static_cast<uint64_t>(b[1]) << 48) |
               (static_cast<uint64_t>(b[2]) << 40) |
               (static_cast<uint64_t>(b[3]) << 32) |
               (static_cast<uint64_t>(b[4]) << 24) |
               (static_cast<uint64_t>(b[5]) << 16) |
               (static_cast<uint64_t>(b[6]) << 8) |
               static_cast<uint64_t>(b[7]);
    }

    void WriteFourCC(uint64_t offset, uint32_t fourcc)
    {
        uint8_t b[4] = {
            static_cast<uint8_t>((fourcc >> 24) & 0xffu),
            static_cast<uint8_t>((fourcc >> 16) & 0xffu),
            static_cast<uint8_t>((fourcc >> 8) & 0xffu),
            static_cast<uint8_t>(fourcc & 0xffu),
        };
        WriteBytes(offset, b, 4);
    }
};

class MemoryByteStore final : public ByteStore {
public:
    MemoryByteStore(uint8_t *data, size_t size) : data_(data), size_(size) {}

    uint64_t Size() const override { return size_; }

    void ReadBytes(uint64_t offset, uint8_t *dst, size_t len) override
    {
        if (len > size_ || offset > size_ - len) {
            throw std::runtime_error("MP4 解密读取越界");
        }
        if (len > 0) std::memcpy(dst, data_ + offset, len);
    }

    void WriteBytes(uint64_t offset, const uint8_t *src, size_t len) override
    {
        if (len > size_ || offset > size_ - len) {
            throw std::runtime_error("MP4 解密写入越界");
        }
        if (len > 0) std::memcpy(data_ + offset, src, len);
    }

    void FillZero(uint64_t offset, uint64_t len) override
    {
        if (offset >= size_ || len == 0) return;
        const uint64_t actual = std::min<uint64_t>(len, size_ - offset);
        std::memset(data_ + offset, 0, static_cast<size_t>(actual));
    }

    void XorRange(uint64_t offset, uint64_t len, Aes128CtrStream &ctr) override
    {
        if (offset >= size_ || len == 0) return;
        const uint64_t actual = std::min<uint64_t>(len, size_ - offset);
        ctr.XorInPlace(data_ + offset, static_cast<size_t>(actual));
    }

    void Flush() override {}

private:
    uint8_t *data_;
    size_t size_;
};

class WindowedFileStore final : public ByteStore {
public:
    explicit WindowedFileStore(const std::string &path, size_t windowCapacity = 1024 * 1024)
        : windowCapacity_(windowCapacity < 64 ? 64 : windowCapacity),
          buf_(windowCapacity_)
    {
        fd_ = open(path.c_str(), O_RDWR);
        if (fd_ < 0) {
            throw std::runtime_error("打开加密媒体文件失败");
        }
        struct stat st {};
        if (fstat(fd_, &st) != 0 || st.st_size < 0) {
            close(fd_);
            fd_ = -1;
            throw std::runtime_error("读取加密媒体文件信息失败");
        }
        fileSize_ = static_cast<uint64_t>(st.st_size);
    }

    ~WindowedFileStore() override
    {
        if (fd_ >= 0) {
            close(fd_);
            fd_ = -1;
        }
    }

    WindowedFileStore(const WindowedFileStore &) = delete;
    WindowedFileStore &operator=(const WindowedFileStore &) = delete;

    uint64_t Size() const override { return fileSize_; }

    void ReadBytes(uint64_t offset, uint8_t *dst, size_t len) override
    {
        if (len > fileSize_ || offset > fileSize_ - len) {
            throw std::runtime_error("MP4 解密读取越界");
        }
        while (len > 0) {
            EnsureLoaded(offset);
            const size_t rel = static_cast<size_t>(offset - winStart_);
            const size_t avail = winLen_ - rel;
            const size_t take = len < avail ? len : avail;
            std::memcpy(dst, buf_.data() + rel, take);
            offset += take;
            dst += take;
            len -= take;
        }
    }

    void WriteBytes(uint64_t offset, const uint8_t *src, size_t len) override
    {
        if (len > fileSize_ || offset > fileSize_ - len) {
            throw std::runtime_error("MP4 解密写入越界");
        }
        while (len > 0) {
            EnsureLoaded(offset);
            const size_t rel = static_cast<size_t>(offset - winStart_);
            const size_t avail = winLen_ - rel;
            const size_t take = len < avail ? len : avail;
            std::memcpy(buf_.data() + rel, src, take);
            MarkDirty(rel, rel + take);
            offset += take;
            src += take;
            len -= take;
        }
    }

    void FillZero(uint64_t offset, uint64_t len) override
    {
        if (offset >= fileSize_ || len == 0) return;
        len = std::min<uint64_t>(len, fileSize_ - offset);
        while (len > 0) {
            EnsureLoaded(offset);
            const size_t rel = static_cast<size_t>(offset - winStart_);
            const size_t avail = winLen_ - rel;
            const size_t take = static_cast<size_t>(std::min<uint64_t>(len, avail));
            std::memset(buf_.data() + rel, 0, take);
            MarkDirty(rel, rel + take);
            offset += take;
            len -= take;
        }
    }

    void XorRange(uint64_t offset, uint64_t len, Aes128CtrStream &ctr) override
    {
        if (offset >= fileSize_ || len == 0) return;
        len = std::min<uint64_t>(len, fileSize_ - offset);
        while (len > 0) {
            EnsureLoaded(offset);
            const size_t rel = static_cast<size_t>(offset - winStart_);
            const size_t avail = winLen_ - rel;
            const size_t take = static_cast<size_t>(std::min<uint64_t>(len, avail));
            ctr.XorInPlace(buf_.data() + rel, take);
            MarkDirty(rel, rel + take);
            offset += take;
            len -= take;
        }
    }

    void Flush() override
    {
        FlushWindow();
    }

private:
    static void PreadAll(int fd, uint8_t *dst, size_t len, uint64_t offset)
    {
        size_t done = 0;
        while (done < len) {
            const ssize_t n = pread(fd, dst + done, len - done, static_cast<off_t>(offset + done));
            if (n < 0) {
                if (errno == EINTR) continue;
                throw std::runtime_error("读取加密媒体文件失败");
            }
            if (n == 0) {
                throw std::runtime_error("读取加密媒体文件意外结束");
            }
            done += static_cast<size_t>(n);
        }
    }

    static void PwriteAll(int fd, const uint8_t *src, size_t len, uint64_t offset)
    {
        size_t done = 0;
        while (done < len) {
            const ssize_t n = pwrite(fd, src + done, len - done, static_cast<off_t>(offset + done));
            if (n < 0) {
                if (errno == EINTR) continue;
                throw std::runtime_error("写入解密媒体文件失败");
            }
            if (n == 0) {
                throw std::runtime_error("写入解密媒体文件失败");
            }
            done += static_cast<size_t>(n);
        }
    }

    void FlushWindow()
    {
        if (!dirty_ || dirtyHi_ <= dirtyLo_) {
            dirty_ = false;
            dirtyLo_ = 0;
            dirtyHi_ = 0;
            return;
        }
        PwriteAll(fd_, buf_.data() + dirtyLo_, dirtyHi_ - dirtyLo_, winStart_ + dirtyLo_);
        dirty_ = false;
        dirtyLo_ = 0;
        dirtyHi_ = 0;
    }

    void EnsureLoaded(uint64_t offset)
    {
        if (winLen_ > 0 && offset >= winStart_ && offset < winStart_ + winLen_) {
            return;
        }
        FlushWindow();
        const uint64_t align = windowCapacity_ >= 4096 ? 4096ULL : 1ULL;
        const uint64_t newStart = offset & ~(align - 1ULL);
        const size_t toRead = static_cast<size_t>(std::min<uint64_t>(windowCapacity_, fileSize_ - newStart));
        PreadAll(fd_, buf_.data(), toRead, newStart);
        winStart_ = newStart;
        winLen_ = toRead;
    }

    void MarkDirty(size_t lo, size_t hi)
    {
        if (!dirty_) {
            dirty_ = true;
            dirtyLo_ = lo;
            dirtyHi_ = hi;
        } else {
            if (lo < dirtyLo_) dirtyLo_ = lo;
            if (hi > dirtyHi_) dirtyHi_ = hi;
        }
    }

    int fd_ = -1;
    uint64_t fileSize_ = 0;
    size_t windowCapacity_ = 1024 * 1024;
    std::vector<uint8_t> buf_;
    uint64_t winStart_ = 0;
    size_t winLen_ = 0;
    bool dirty_ = false;
    size_t dirtyLo_ = 0;
    size_t dirtyHi_ = 0;
};

/* ==================== ISO BMFF Box 与 CENC 解析 ==================== */

struct BoxSpan {
    uint32_t type = 0;
    uint64_t start = 0;
    uint64_t headerSize = 0;
    uint64_t end = 0;
};

struct SubsampleRange {
    uint16_t clearBytes = 0;
    uint32_t encryptedBytes = 0;
};

struct SampleAuxEntry {
    uint8_t iv[16] = {};
    uint8_t ivLen = 0;
    uint32_t subStart = 0;
    uint32_t subCount = 0;
};

struct SampleAuxTable {
    std::vector<SampleAuxEntry> entries;
    std::vector<SubsampleRange> subsamples;
};

struct SampleLocation {
    uint64_t offset = 0;
    uint32_t size = 0;
};

struct TrackEncryptionInfo {
    uint32_t trackId = 0;
    uint32_t originalFormat = 0;
    uint32_t schemeType = 0;
    bool isProtected = false;
    uint8_t perSampleIvSize = 0;
    std::vector<uint8_t> constantIv;
    uint64_t entryBoxStart = 0;
    bool hasSinf = false;
    BoxSpan sinfBox;
};

inline int HexDigit(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

inline std::array<uint8_t, 16> ParseHexKey16(const std::string &keyHex)
{
    size_t start = 0;
    size_t end = keyHex.size();
    while (start < end && (keyHex[start] == ' ' || keyHex[start] == '\t' ||
                           keyHex[start] == '\r' || keyHex[start] == '\n')) {
        ++start;
    }
    while (end > start && (keyHex[end - 1] == ' ' || keyHex[end - 1] == '\t' ||
                           keyHex[end - 1] == '\r' || keyHex[end - 1] == '\n')) {
        --end;
    }
    if (end - start != 32) {
        throw std::runtime_error("CENC AES-128 密钥必须为 32 位十六进制字符串");
    }
    std::array<uint8_t, 16> out{};
    for (size_t i = 0; i < 16; ++i) {
        const int hi = HexDigit(keyHex[start + i * 2]);
        const int lo = HexDigit(keyHex[start + i * 2 + 1]);
        if (hi < 0 || lo < 0) {
            throw std::runtime_error("CENC AES-128 密钥必须为 32 位十六进制字符串");
        }
        out[i] = static_cast<uint8_t>((hi << 4) | lo);
    }
    return out;
}

inline std::vector<BoxSpan> IterBoxes(ByteStore &store, uint64_t start, uint64_t end)
{
    std::vector<BoxSpan> out;
    uint64_t pos = start;
    while (pos + 8 <= end) {
        const uint32_t size32 = store.ReadU32(pos);
        const uint32_t type = store.ReadU32(pos + 4);
        uint64_t headerSize = 8;
        uint64_t boxEnd = 0;
        if (size32 == 0) {
            boxEnd = end;
        } else if (size32 == 1) {
            if (pos + 16 > end) break;
            const uint64_t size64 = store.ReadU64(pos + 8);
            if (size64 < 16 || size64 > end - pos) break;
            headerSize = 16;
            boxEnd = pos + size64;
        } else {
            if (size32 < 8 || static_cast<uint64_t>(size32) > end - pos) break;
            boxEnd = pos + size32;
        }
        if (boxEnd > end || boxEnd <= pos) break;
        out.push_back(BoxSpan{type, pos, headerSize, boxEnd});
        pos = boxEnd;
    }
    return out;
}

inline const BoxSpan *FindBox(const std::vector<BoxSpan> &boxes, uint32_t type)
{
    for (const BoxSpan &b : boxes) {
        if (b.type == type) return &b;
    }
    return nullptr;
}

inline void OverwriteWithFreeBox(ByteStore &store, const BoxSpan &box)
{
    store.WriteFourCC(box.start + 4, FourCC("free"));
    const uint64_t bodyStart = box.start + box.headerSize;
    if (bodyStart < box.end) {
        store.FillZero(bodyStart, box.end - bodyStart);
    }
}

inline uint32_t ParseTkhdTrackId(ByteStore &store, const BoxSpan &tkhd)
{
    const uint64_t p = tkhd.start + tkhd.headerSize;
    if (p + 20 > tkhd.end) return 0;
    const uint8_t version = store.ReadU8(p);
    const uint64_t trackIdOffset = version == 1 ? p + 20 : p + 12;
    if (trackIdOffset + 4 > tkhd.end) return 0;
    return store.ReadU32(trackIdOffset);
}

inline void ParseSinf(ByteStore &store, const BoxSpan &sinf, TrackEncryptionInfo &info)
{
    const auto children = IterBoxes(store, sinf.start + sinf.headerSize, sinf.end);
    if (const BoxSpan *frma = FindBox(children, FourCC("frma"))) {
        if (frma->start + frma->headerSize + 4 <= frma->end) {
            info.originalFormat = store.ReadU32(frma->start + frma->headerSize);
        }
    }
    if (const BoxSpan *schm = FindBox(children, FourCC("schm"))) {
        if (schm->start + schm->headerSize + 8 <= schm->end) {
            info.schemeType = store.ReadU32(schm->start + schm->headerSize + 4);
        }
    }
    if (const BoxSpan *schi = FindBox(children, FourCC("schi"))) {
        const auto schiChildren = IterBoxes(store, schi->start + schi->headerSize, schi->end);
        if (const BoxSpan *tenc = FindBox(schiChildren, FourCC("tenc"))) {
            const uint64_t p = tenc->start + tenc->headerSize;
            if (p + 24 <= tenc->end) {
                const uint8_t version = store.ReadU8(p);
                info.isProtected = store.ReadU8(p + 6) != 0;
                info.perSampleIvSize = store.ReadU8(p + 7);
                if (info.perSampleIvSize == 0 && version >= 1 && p + 25 <= tenc->end) {
                    const uint8_t constIvSize = store.ReadU8(p + 24);
                    if (constIvSize > 0 && p + 25 + constIvSize <= tenc->end) {
                        info.constantIv.resize(constIvSize);
                        store.ReadBytes(p + 25, info.constantIv.data(), constIvSize);
                    }
                }
            }
        }
    }
}

inline bool ParseStsdEncryption(
    ByteStore &store,
    const BoxSpan &stsd,
    uint32_t trackId,
    TrackEncryptionInfo &outInfo
)
{
    const uint64_t p = stsd.start + stsd.headerSize;
    if (p + 8 > stsd.end) return false;
    const uint32_t entryCount = store.ReadU32(p + 4);
    const auto entries = IterBoxes(store, p + 8, stsd.end);
    const size_t limit = std::min<size_t>(entryCount, entries.size());
    for (size_t i = 0; i < limit; ++i) {
        const BoxSpan &entry = entries[i];
        if (entry.type != FourCC("enca") && entry.type != FourCC("encv")) continue;
        uint64_t childOffset = 0;
        const uint64_t bodyStart = entry.start + entry.headerSize;
        if (entry.type == FourCC("enca")) {
            if (bodyStart + 28 > entry.end) continue;
            const uint16_t soundVersion = store.ReadU16(bodyStart + 8);
            const uint64_t extra = soundVersion == 1 ? 16 : (soundVersion == 2 ? 36 : 0);
            childOffset = bodyStart + 28 + extra;
        } else {
            childOffset = bodyStart + 78;
        }
        if (childOffset > entry.end) continue;
        const auto subBoxes = IterBoxes(store, childOffset, entry.end);
        const BoxSpan *sinf = FindBox(subBoxes, FourCC("sinf"));
        if (!sinf) continue;

        TrackEncryptionInfo info;
        info.trackId = trackId;
        info.entryBoxStart = entry.start;
        info.hasSinf = true;
        info.sinfBox = *sinf;
        ParseSinf(store, *sinf, info);
        if (info.originalFormat != 0) {
            outInfo = std::move(info);
            return true;
        }
    }
    return false;
}

inline SampleAuxTable ParseSencBox(ByteStore &store, const BoxSpan &senc, uint8_t defaultIvSize)
{
    SampleAuxTable table;
    const uint64_t p = senc.start + senc.headerSize;
    if (p + 8 > senc.end) return table;
    const uint32_t flags = (static_cast<uint32_t>(store.ReadU8(p + 1)) << 16) |
                           (static_cast<uint32_t>(store.ReadU8(p + 2)) << 8) |
                           static_cast<uint32_t>(store.ReadU8(p + 3));
    const bool useSubsamples = (flags & 0x000002u) != 0;
    const uint32_t sampleCount = store.ReadU32(p + 4);
    uint64_t cursor = p + 8;
    const uint64_t minEntrySize = static_cast<uint64_t>(defaultIvSize) + (useSubsamples ? 2ULL : 0ULL);
    if (minEntrySize == 0) {
        return table;
    }
    const uint64_t maxEntries = (senc.end - cursor) / minEntrySize;
    const uint32_t count = static_cast<uint32_t>(std::min<uint64_t>(sampleCount, maxEntries));
    table.entries.reserve(count);

    for (uint32_t i = 0; i < count; ++i) {
        if (cursor + defaultIvSize > senc.end) break;
        SampleAuxEntry entry;
        if (defaultIvSize > 0) {
            const uint8_t copyLen = defaultIvSize < 16 ? defaultIvSize : 16;
            store.ReadBytes(cursor, entry.iv, copyLen);
            entry.ivLen = copyLen;
        }
        cursor += defaultIvSize;
        if (useSubsamples) {
            if (cursor + 2 > senc.end) break;
            const uint16_t subCount = store.ReadU16(cursor);
            cursor += 2;
            const uint64_t subBytes = static_cast<uint64_t>(subCount) * 6ULL;
            if (subBytes > senc.end - cursor) break;
            entry.subStart = static_cast<uint32_t>(table.subsamples.size());
            entry.subCount = subCount;
            for (uint16_t s = 0; s < subCount; ++s) {
                const uint16_t clearBytes = store.ReadU16(cursor);
                const uint32_t encryptedBytes = store.ReadU32(cursor + 2);
                cursor += 6;
                table.subsamples.push_back(SubsampleRange{clearBytes, encryptedBytes});
            }
        }
        table.entries.push_back(entry);
    }
    return table;
}

inline std::vector<uint8_t> ParseSaizSizes(ByteStore &store, const BoxSpan &saiz)
{
    std::vector<uint8_t> out;
    const uint64_t p = saiz.start + saiz.headerSize;
    if (p + 9 > saiz.end) return out;
    const uint32_t flags = (static_cast<uint32_t>(store.ReadU8(p + 1)) << 16) |
                           (static_cast<uint32_t>(store.ReadU8(p + 2)) << 8) |
                           static_cast<uint32_t>(store.ReadU8(p + 3));
    uint64_t cursor = p + 4;
    if ((flags & 1u) != 0) {
        if (cursor + 8 > saiz.end) return out;
        if (store.ReadU32(cursor) != FourCC("cenc")) return out;
        cursor += 8;
    }
    if (cursor + 5 > saiz.end) return out;
    const uint8_t defaultSize = store.ReadU8(cursor);
    const uint32_t sampleCount = store.ReadU32(cursor + 1);
    cursor += 5;
    if (defaultSize > 0) {
        constexpr uint32_t kMaxSamples = 10000000u;
        const uint32_t count = sampleCount < kMaxSamples ? sampleCount : kMaxSamples;
        out.assign(count, defaultSize);
    } else {
        const uint64_t avail = saiz.end - cursor;
        const size_t count = static_cast<size_t>(std::min<uint64_t>(sampleCount, avail));
        out.resize(count);
        if (count > 0) {
            store.ReadBytes(cursor, out.data(), count);
        }
    }
    return out;
}

inline std::vector<uint64_t> ParseSaioOffsets(ByteStore &store, const BoxSpan &saio)
{
    std::vector<uint64_t> out;
    const uint64_t p = saio.start + saio.headerSize;
    if (p + 8 > saio.end) return out;
    const uint8_t version = store.ReadU8(p);
    const uint32_t flags = (static_cast<uint32_t>(store.ReadU8(p + 1)) << 16) |
                           (static_cast<uint32_t>(store.ReadU8(p + 2)) << 8) |
                           static_cast<uint32_t>(store.ReadU8(p + 3));
    uint64_t cursor = p + 4;
    if ((flags & 1u) != 0) {
        if (cursor + 8 > saio.end) return out;
        if (store.ReadU32(cursor) != FourCC("cenc")) return out;
        cursor += 8;
    }
    if (cursor + 4 > saio.end) return out;
    const uint32_t entryCount = store.ReadU32(cursor);
    cursor += 4;
    const uint64_t stride = version == 0 ? 4ULL : 8ULL;
    const uint32_t count = static_cast<uint32_t>(std::min<uint64_t>(entryCount, (saio.end - cursor) / stride));
    out.reserve(count);
    for (uint32_t i = 0; i < count; ++i) {
        if (version == 0) {
            out.push_back(store.ReadU32(cursor));
            cursor += 4;
        } else {
            out.push_back(store.ReadU64(cursor));
            cursor += 8;
        }
    }
    return out;
}

inline SampleAuxTable ParseAuxFromSaioSaiz(
    ByteStore &store,
    const BoxSpan &saio,
    const BoxSpan &saiz,
    uint64_t baseOffset,
    uint8_t ivSize
)
{
    SampleAuxTable table;
    const auto sizes = ParseSaizSizes(store, saiz);
    const auto offsets = ParseSaioOffsets(store, saio);
    if (sizes.empty() || offsets.empty()) return table;

    const uint64_t fileSize = store.Size();
    const bool singleOffset = offsets.size() == 1;
    bool cursorValid = offsets[0] <= fileSize && baseOffset <= fileSize - offsets[0];
    uint64_t cursor = cursorValid ? (baseOffset + offsets[0]) : fileSize;
    table.entries.reserve(sizes.size());

    for (size_t i = 0; i < sizes.size(); ++i) {
        if (!singleOffset) {
            if (i >= offsets.size()) break;
            cursorValid = offsets[i] <= fileSize && baseOffset <= fileSize - offsets[i];
            cursor = cursorValid ? (baseOffset + offsets[i]) : fileSize;
        }
        const uint32_t entrySize = sizes[i];
        if (!cursorValid || entrySize < ivSize || cursor > fileSize || entrySize > fileSize - cursor) {
            table.entries.push_back(SampleAuxEntry{});
            if (cursorValid && entrySize <= fileSize - cursor) {
                cursor += entrySize;
            } else {
                cursorValid = false;
            }
            continue;
        }
        SampleAuxEntry entry;
        if (ivSize > 0) {
            const uint8_t copyLen = ivSize < 16 ? ivSize : 16;
            store.ReadBytes(cursor, entry.iv, copyLen);
            entry.ivLen = copyLen;
        }
        if (entrySize > static_cast<uint32_t>(ivSize) + 2u) {
            const uint16_t subCount = store.ReadU16(cursor + ivSize);
            const uint64_t subStart = cursor + ivSize + 2;
            const uint64_t subBytes = static_cast<uint64_t>(subCount) * 6ULL;
            if (subStart + subBytes <= cursor + entrySize) {
                entry.subStart = static_cast<uint32_t>(table.subsamples.size());
                entry.subCount = subCount;
                for (uint16_t s = 0; s < subCount; ++s) {
                    const uint64_t sp = subStart + static_cast<uint64_t>(s) * 6ULL;
                    table.subsamples.push_back(SubsampleRange{
                        store.ReadU16(sp),
                        store.ReadU32(sp + 2),
                    });
                }
            }
        }
        table.entries.push_back(entry);
        cursor += entrySize;
    }
    return table;
}

inline std::vector<SampleLocation> ParseStblSampleLocations(
    ByteStore &store,
    const std::vector<BoxSpan> &stblChildren
)
{
    std::vector<SampleLocation> locations;
    const BoxSpan *stsz = FindBox(stblChildren, FourCC("stsz"));
    const BoxSpan *stsc = FindBox(stblChildren, FourCC("stsc"));
    const BoxSpan *stco = FindBox(stblChildren, FourCC("stco"));
    const BoxSpan *co64 = FindBox(stblChildren, FourCC("co64"));
    if (!stsz || !stsc || (!stco && !co64)) return locations;

    // 1. Sample sizes
    const uint64_t sp = stsz->start + stsz->headerSize;
    if (sp + 12 > stsz->end) return locations;
    const uint32_t uniformSize = store.ReadU32(sp + 4);
    const uint32_t sampleCount = store.ReadU32(sp + 8);
    if (sampleCount == 0) return locations;

    std::vector<uint32_t> sampleSizes;
    if (uniformSize > 0) {
        const uint64_t maxUniform = std::min<uint64_t>(10000000ULL, store.Size() / uniformSize + 1ULL);
        const uint32_t count = static_cast<uint32_t>(std::min<uint64_t>(sampleCount, maxUniform));
        sampleSizes.assign(count, uniformSize);
    } else {
        uint64_t c = sp + 12;
        const uint32_t count = static_cast<uint32_t>(std::min<uint64_t>(sampleCount, (stsz->end - c) / 4ULL));
        sampleSizes.reserve(count);
        for (uint32_t i = 0; i < count; ++i) {
            sampleSizes.push_back(store.ReadU32(c));
            c += 4;
        }
    }
    if (sampleSizes.empty()) return locations;

    // 2. Chunk offsets
    std::vector<uint64_t> chunkOffsets;
    if (stco) {
        const uint64_t cp = stco->start + stco->headerSize;
        if (cp + 8 <= stco->end) {
            const uint32_t rawCount = store.ReadU32(cp + 4);
            uint64_t c = cp + 8;
            const uint32_t count = static_cast<uint32_t>(std::min<uint64_t>(rawCount, (stco->end - c) / 4ULL));
            chunkOffsets.reserve(count);
            for (uint32_t i = 0; i < count; ++i) {
                chunkOffsets.push_back(store.ReadU32(c));
                c += 4;
            }
        }
    } else if (co64) {
        const uint64_t cp = co64->start + co64->headerSize;
        if (cp + 8 <= co64->end) {
            const uint32_t rawCount = store.ReadU32(cp + 4);
            uint64_t c = cp + 8;
            const uint32_t count = static_cast<uint32_t>(std::min<uint64_t>(rawCount, (co64->end - c) / 8ULL));
            chunkOffsets.reserve(count);
            for (uint32_t i = 0; i < count; ++i) {
                chunkOffsets.push_back(store.ReadU64(c));
                c += 8;
            }
        }
    }
    if (chunkOffsets.empty()) return locations;

    // 3. Sample-to-chunk runs
    const uint64_t scp = stsc->start + stsc->headerSize;
    if (scp + 8 > stsc->end) return locations;
    const uint32_t rawRunCount = store.ReadU32(scp + 4);
    uint64_t rc = scp + 8;
    const uint32_t runCount = static_cast<uint32_t>(std::min<uint64_t>(rawRunCount, (stsc->end - rc) / 12ULL));
    if (runCount == 0) return locations;

    std::vector<uint32_t> firstChunks;
    std::vector<uint32_t> samplesPerChunk;
    firstChunks.reserve(runCount);
    samplesPerChunk.reserve(runCount);
    for (uint32_t i = 0; i < runCount; ++i) {
        firstChunks.push_back(store.ReadU32(rc));
        samplesPerChunk.push_back(store.ReadU32(rc + 4));
        rc += 12;
    }

    locations.reserve(sampleSizes.size());
    size_t sampleIdx = 0;
    const uint64_t totalChunks = chunkOffsets.size();
    for (size_t r = 0; r < firstChunks.size() && sampleIdx < sampleSizes.size(); ++r) {
        const uint64_t startChunk = firstChunks[r]; // 1-based
        const uint64_t endChunk = (r + 1 < firstChunks.size()) ? firstChunks[r + 1] : (totalChunks + 1ULL);
        const uint32_t spc = samplesPerChunk[r];
        if (startChunk == 0 || startChunk > totalChunks) break;
        for (uint64_t ch = startChunk; ch < endChunk && sampleIdx < sampleSizes.size(); ++ch) {
            const uint64_t chunkIdx = ch - 1;
            if (chunkIdx >= totalChunks) break;
            uint64_t offset = chunkOffsets[static_cast<size_t>(chunkIdx)];
            for (uint32_t k = 0; k < spc && sampleIdx < sampleSizes.size(); ++k) {
                const uint32_t sz = sampleSizes[sampleIdx++];
                locations.push_back(SampleLocation{offset, sz});
                offset += sz;
            }
        }
    }
    return locations;
}

inline uint32_t DecryptSampleList(
    ByteStore &store,
    Aes128CtrStream &ctr,
    const std::vector<SampleLocation> &locations,
    const SampleAuxTable &auxTable,
    const std::vector<uint8_t> &constantIv
)
{
    const uint64_t fileSize = store.Size();
    uint32_t decryptedCount = 0;
    for (size_t i = 0; i < locations.size(); ++i) {
        const SampleLocation &loc = locations[i];
        if (loc.size == 0 || loc.offset > fileSize || loc.size > fileSize - loc.offset) continue;

        const SampleAuxEntry *aux = i < auxTable.entries.size() ? &auxTable.entries[i] : nullptr;
        const uint8_t *ivPtr = nullptr;
        size_t ivLen = 0;
        if (aux && aux->ivLen > 0) {
            ivPtr = aux->iv;
            ivLen = aux->ivLen;
        } else if (!constantIv.empty()) {
            ivPtr = constantIv.data();
            ivLen = constantIv.size();
        }
        if (ivPtr == nullptr || ivLen == 0) continue;

        ctr.Reset(ivPtr, ivLen);
        if (aux && aux->subCount > 0) {
            uint64_t cursor = loc.offset;
            const uint64_t sampleEnd = loc.offset + loc.size;
            for (uint32_t s = 0; s < aux->subCount && cursor < sampleEnd; ++s) {
                const SubsampleRange &sub = auxTable.subsamples[aux->subStart + s];
                if (sub.clearBytes >= sampleEnd - cursor) break;
                cursor += sub.clearBytes;
                const uint64_t avail = sampleEnd - cursor;
                const uint64_t encLen = sub.encryptedBytes > avail ? avail : sub.encryptedBytes;
                if (encLen > 0) {
                    store.XorRange(cursor, encLen, ctr);
                    cursor += encLen;
                }
            }
        } else {
            store.XorRange(loc.offset, loc.size, ctr);
        }
        ++decryptedCount;
    }
    return decryptedCount;
}

inline uint32_t DecryptMoofFragment(
    ByteStore &store,
    const BoxSpan &moof,
    const std::unordered_map<uint32_t, TrackEncryptionInfo> &tracksById,
    Aes128CtrStream &ctr
)
{
    const auto moofChildren = IterBoxes(store, moof.start + moof.headerSize, moof.end);
    uint32_t decryptedSamples = 0;

    for (const BoxSpan &child : moofChildren) {
        if (child.type == FourCC("pssh")) {
            OverwriteWithFreeBox(store, child);
            continue;
        }
        if (child.type != FourCC("traf")) continue;

        const auto trafChildren = IterBoxes(store, child.start + child.headerSize, child.end);
        const BoxSpan *tfhd = FindBox(trafChildren, FourCC("tfhd"));
        if (!tfhd) continue;

        const uint64_t tp = tfhd->start + tfhd->headerSize;
        if (tp + 8 > tfhd->end) continue;
        const uint32_t tfFlags = (static_cast<uint32_t>(store.ReadU8(tp + 1)) << 16) |
                                 (static_cast<uint32_t>(store.ReadU8(tp + 2)) << 8) |
                                 static_cast<uint32_t>(store.ReadU8(tp + 3));
        const uint32_t trackId = store.ReadU32(tp + 4);
        const auto it = tracksById.find(trackId);
        if (it == tracksById.end() || !it->second.isProtected) continue;
        const TrackEncryptionInfo &trackInfo = it->second;

        uint64_t tc = tp + 8;
        uint64_t baseDataOffset = moof.start;
        if ((tfFlags & 0x000001u) != 0) {
            if (tc + 8 > tfhd->end) continue;
            baseDataOffset = store.ReadU64(tc);
            tc += 8;
        }
        if ((tfFlags & 0x000002u) != 0) tc += 4; // sample_description_index
        if ((tfFlags & 0x000008u) != 0) tc += 4; // default_sample_duration
        uint32_t defaultSampleSize = 0;
        if ((tfFlags & 0x000010u) != 0) {
            if (tc + 4 > tfhd->end) continue;
            defaultSampleSize = store.ReadU32(tc);
        }

        std::vector<SampleLocation> locations;
        int64_t runningOffset = static_cast<int64_t>(baseDataOffset);
        const int64_t fileLimit = static_cast<int64_t>(store.Size());
        for (const BoxSpan &trun : trafChildren) {
            if (trun.type != FourCC("trun")) continue;
            const uint64_t trp = trun.start + trun.headerSize;
            if (trp + 8 > trun.end) continue;
            const uint32_t trFlags = (static_cast<uint32_t>(store.ReadU8(trp + 1)) << 16) |
                                     (static_cast<uint32_t>(store.ReadU8(trp + 2)) << 8) |
                                     static_cast<uint32_t>(store.ReadU8(trp + 3));
            const uint32_t sampleCount = store.ReadU32(trp + 4);
            uint64_t c = trp + 8;
            if ((trFlags & 0x000001u) != 0) {
                if (c + 4 > trun.end) continue;
                runningOffset = static_cast<int64_t>(baseDataOffset) + static_cast<int64_t>(store.ReadI32(c));
                c += 4;
            }
            if ((trFlags & 0x000004u) != 0) c += 4; // first_sample_flags
            const bool hasDuration = (trFlags & 0x000100u) != 0;
            const bool hasSize = (trFlags & 0x000200u) != 0;
            const bool hasFlags = (trFlags & 0x000400u) != 0;
            const bool hasCto = (trFlags & 0x000800u) != 0;
            const uint64_t entryStride = (hasDuration ? 4ULL : 0ULL) + (hasSize ? 4ULL : 0ULL) +
                                         (hasFlags ? 4ULL : 0ULL) + (hasCto ? 4ULL : 0ULL);
            uint32_t maxSamples = sampleCount;
            if (entryStride > 0 && c <= trun.end) {
                maxSamples = static_cast<uint32_t>(std::min<uint64_t>(sampleCount, (trun.end - c) / entryStride));
            } else if (entryStride == 0) {
                maxSamples = sampleCount < 1000000u ? sampleCount : 1000000u;
            }
            locations.reserve(locations.size() + maxSamples);

            for (uint32_t s = 0; s < maxSamples; ++s) {
                if (hasDuration) {
                    if (c + 4 > trun.end) break;
                    c += 4;
                }
                uint32_t sz = defaultSampleSize;
                if (hasSize) {
                    if (c + 4 > trun.end) break;
                    sz = store.ReadU32(c);
                    c += 4;
                }
                if (hasFlags) {
                    if (c + 4 > trun.end) break;
                    c += 4;
                }
                if (hasCto) {
                    if (c + 4 > trun.end) break;
                    c += 4;
                }
                if (runningOffset >= 0) {
                    locations.push_back(SampleLocation{static_cast<uint64_t>(runningOffset), sz});
                }
                runningOffset += static_cast<int64_t>(sz);
                if (entryStride == 0 && runningOffset > fileLimit) break;
            }
        }

        const BoxSpan *senc = FindBox(trafChildren, FourCC("senc"));
        const BoxSpan *saio = FindBox(trafChildren, FourCC("saio"));
        const BoxSpan *saiz = FindBox(trafChildren, FourCC("saiz"));
        SampleAuxTable auxTable;
        if (senc) {
            auxTable = ParseSencBox(store, *senc, trackInfo.perSampleIvSize);
        } else if (saio && saiz) {
            auxTable = ParseAuxFromSaioSaiz(store, *saio, *saiz, baseDataOffset, trackInfo.perSampleIvSize);
        }

        decryptedSamples += DecryptSampleList(store, ctr, locations, auxTable, trackInfo.constantIv);

        if (senc) OverwriteWithFreeBox(store, *senc);
        if (saio) OverwriteWithFreeBox(store, *saio);
        if (saiz) OverwriteWithFreeBox(store, *saiz);
    }
    return decryptedSamples;
}

inline DecryptResult DecryptStore(ByteStore &store, const std::string &keyHex)
{
    DecryptResult result;
    if (store.Size() < 16) {
        return result;
    }
    const auto keyBytes = ParseHexKey16(keyHex);
    Aes128CtrStream ctr(keyBytes);

    const auto topBoxes = IterBoxes(store, 0, store.Size());
    const BoxSpan *moov = FindBox(topBoxes, FourCC("moov"));
    if (!moov) {
        return result;
    }

    const auto moovChildren = IterBoxes(store, moov->start + moov->headerSize, moov->end);
    std::unordered_map<uint32_t, TrackEncryptionInfo> tracksById;
    std::vector<BoxSpan> psshBoxes;
    std::vector<BoxSpan> metadataToFree;
    uint32_t totalSamples = 0;

    for (const BoxSpan &child : moovChildren) {
        if (child.type == FourCC("pssh")) {
            psshBoxes.push_back(child);
            continue;
        }
        if (child.type != FourCC("trak")) continue;

        const auto trakChildren = IterBoxes(store, child.start + child.headerSize, child.end);
        const BoxSpan *tkhd = FindBox(trakChildren, FourCC("tkhd"));
        const BoxSpan *mdia = FindBox(trakChildren, FourCC("mdia"));
        if (!tkhd || !mdia) continue;

        const uint32_t trackId = ParseTkhdTrackId(store, *tkhd);
        const auto mdiaChildren = IterBoxes(store, mdia->start + mdia->headerSize, mdia->end);
        const BoxSpan *minf = FindBox(mdiaChildren, FourCC("minf"));
        if (!minf) continue;
        const auto minfChildren = IterBoxes(store, minf->start + minf->headerSize, minf->end);
        const BoxSpan *stbl = FindBox(minfChildren, FourCC("stbl"));
        if (!stbl) continue;
        const auto stblChildren = IterBoxes(store, stbl->start + stbl->headerSize, stbl->end);
        const BoxSpan *stsd = FindBox(stblChildren, FourCC("stsd"));
        if (!stsd) continue;

        TrackEncryptionInfo encInfo;
        if (!ParseStsdEncryption(store, *stsd, trackId, encInfo)) continue;
        if (encInfo.schemeType != 0 && encInfo.schemeType != FourCC("cenc")) {
            throw std::runtime_error(
                "不支持的 MP4 加密方案: " + FourCCToString(encInfo.schemeType) + "（仅支持 cenc）"
            );
        }

        const auto stblLocations = ParseStblSampleLocations(store, stblChildren);
        const BoxSpan *senc = FindBox(stblChildren, FourCC("senc"));
        if (!senc) senc = FindBox(trakChildren, FourCC("senc"));
        const BoxSpan *saio = FindBox(stblChildren, FourCC("saio"));
        if (!saio) saio = FindBox(trakChildren, FourCC("saio"));
        const BoxSpan *saiz = FindBox(stblChildren, FourCC("saiz"));
        if (!saiz) saiz = FindBox(trakChildren, FourCC("saiz"));

        if (!stblLocations.empty() && encInfo.isProtected) {
            SampleAuxTable auxTable;
            if (senc) {
                auxTable = ParseSencBox(store, *senc, encInfo.perSampleIvSize);
            } else if (saio && saiz) {
                auxTable = ParseAuxFromSaioSaiz(store, *saio, *saiz, 0, encInfo.perSampleIvSize);
            }
            totalSamples += DecryptSampleList(store, ctr, stblLocations, auxTable, encInfo.constantIv);
        }
        if (senc) metadataToFree.push_back(*senc);
        if (saio) metadataToFree.push_back(*saio);
        if (saiz) metadataToFree.push_back(*saiz);
        tracksById[trackId] = std::move(encInfo);
    }

    if (tracksById.empty()) {
        return result;
    }

    for (const BoxSpan &top : topBoxes) {
        if (top.type == FourCC("moof")) {
            totalSamples += DecryptMoofFragment(store, top, tracksById, ctr);
        }
    }

    for (const auto &entry : tracksById) {
        const TrackEncryptionInfo &info = entry.second;
        if (info.originalFormat != 0) {
            store.WriteFourCC(info.entryBoxStart + 4, info.originalFormat);
        }
        if (info.hasSinf) {
            OverwriteWithFreeBox(store, info.sinfBox);
        }
    }
    for (const BoxSpan &pssh : psshBoxes) OverwriteWithFreeBox(store, pssh);
    for (const BoxSpan &meta : metadataToFree) OverwriteWithFreeBox(store, meta);

    store.Flush();

    result.decrypted = true;
    result.trackCount = static_cast<uint32_t>(tracksById.size());
    result.sampleCount = totalSamples;
    return result;
}

inline DecryptResult DecryptFileInPlace(const std::string &path, const std::string &keyHex)
{
    WindowedFileStore store(path);
    return DecryptStore(store, keyHex);
}

}  // namespace mp4cenc
