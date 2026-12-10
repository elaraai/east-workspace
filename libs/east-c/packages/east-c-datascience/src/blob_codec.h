/*
 * Compact little-endian binary codec for portable east-c <-> east-py model
 * blobs. Every blob opens with an 8-byte ASCII magic tag (`E3LGB001`,
 * `E3GPR001`, `E3INT001`, `E3KDE001`, `E3SCL001`, `E3ENC001`, `E3GMM001`,
 * `E3CHN001`, `E3PMC001`), followed by fixed-width little-endian scalars,
 * length-prefixed strings/bytes, and packed IEEE-754 float64 / int64 arrays.
 *
 * Mirrors `east_py_datascience/_blob_codec.py` byte for byte.
 */
#ifndef EAST_DATASCIENCE_BLOB_CODEC_H
#define EAST_DATASCIENCE_BLOB_CODEC_H

#include "value_util.h"

#include <cstdint>
#include <cstring>
#include <limits>
#include <string>
#include <string_view>
#include <vector>

#if defined(__BYTE_ORDER__) && defined(__ORDER_LITTLE_ENDIAN__) &&                                 \
    __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__
#error "blob_codec.h requires a little-endian host"
#endif
static_assert(sizeof(double) == 8 && std::numeric_limits<double>::is_iec559,
              "blob_codec.h requires 64-bit IEEE-754 double");

namespace east_ds
{

class BlobWriter
{
  public:
    explicit BlobWriter(const char magic[8])
    {
        buf_.insert(buf_.end(), magic, magic + 8);
    }

    void u8(uint8_t v)
    {
        buf_.push_back(static_cast<char>(v));
    }

    void u32(uint32_t v)
    {
        append_le(v);
    }

    void u64(uint64_t v)
    {
        append_le(v);
    }

    void i64(int64_t v)
    {
        append_le(static_cast<uint64_t>(v));
    }

    void f64(double v)
    {
        uint64_t bits = 0;
        std::memcpy(&bits, &v, sizeof(bits));
        append_le(bits);
    }

    void bytes(std::string_view s)
    {
        u64(static_cast<uint64_t>(s.size()));
        buf_.insert(buf_.end(), s.data(), s.data() + s.size());
    }

    void f64_vec(const double *data, size_t n)
    {
        u64(static_cast<uint64_t>(n));
        if (n == 0) return;
        const size_t off = buf_.size();
        buf_.resize(off + n * sizeof(double));
        std::memcpy(buf_.data() + off, data, n * sizeof(double));
    }

    void f64_vec(const std::vector<double> &xs)
    {
        f64_vec(xs.data(), xs.size());
    }

    void i64_vec(const int64_t *data, size_t n)
    {
        u64(static_cast<uint64_t>(n));
        if (n == 0) return;
        const size_t off = buf_.size();
        buf_.resize(off + n * sizeof(int64_t));
        std::memcpy(buf_.data() + off, data, n * sizeof(int64_t));
    }

    void i64_vec(const std::vector<int64_t> &xs)
    {
        i64_vec(xs.data(), xs.size());
    }

    const std::string &str() const
    {
        return buf_;
    }

    EastValue *to_blob() const
    {
        return blob(buf_.data(), buf_.size());
    }

  private:
    template <typename U> void append_le(U v)
    {
        for (size_t i = 0; i < sizeof(U); i++) {
            buf_.push_back(static_cast<char>((v >> (8 * i)) & 0xFFu));
        }
    }

    std::string buf_;
};

class BlobReader
{
  public:
    BlobReader(std::string_view data, const char magic[8], const char *fn)
        : data_(data), pos_(8), fn_(fn)
    {
        if (data.size() < 8 || std::memcmp(data.data(), magic, 8) != 0) {
            throw Error(
                msg(fn, "this model was saved by an earlier release of east-py-datascience, whose "
                        "libraries this one cannot read: train it again with this release"));
        }
    }

    uint8_t u8()
    {
        require(1);
        return static_cast<uint8_t>(data_[pos_++]);
    }

    uint32_t u32()
    {
        return read_le<uint32_t>();
    }

    uint64_t u64()
    {
        return read_le<uint64_t>();
    }

    int64_t i64()
    {
        return static_cast<int64_t>(read_le<uint64_t>());
    }

    double f64()
    {
        uint64_t bits = read_le<uint64_t>();
        double v = 0.0;
        std::memcpy(&v, &bits, sizeof(v));
        return v;
    }

    std::string_view bytes()
    {
        uint64_t n = u64();
        if (n > data_.size() - pos_) throw Error(msg(fn_, "truncated model blob"));
        std::string_view out(data_.data() + pos_, static_cast<size_t>(n));
        pos_ += static_cast<size_t>(n);
        return out;
    }

    std::string string()
    {
        return std::string(bytes());
    }

    std::vector<double> f64_vec()
    {
        uint64_t n = u64();
        if (n > (data_.size() - pos_) / sizeof(double))
            throw Error(msg(fn_, "truncated model blob"));
        std::vector<double> out(static_cast<size_t>(n));
        if (n > 0) {
            std::memcpy(out.data(), data_.data() + pos_, static_cast<size_t>(n) * sizeof(double));
            pos_ += static_cast<size_t>(n) * sizeof(double);
        }
        return out;
    }

    std::vector<int64_t> i64_vec()
    {
        uint64_t n = u64();
        if (n > (data_.size() - pos_) / sizeof(int64_t))
            throw Error(msg(fn_, "truncated model blob"));
        std::vector<int64_t> out(static_cast<size_t>(n));
        if (n > 0) {
            std::memcpy(out.data(), data_.data() + pos_, static_cast<size_t>(n) * sizeof(int64_t));
            pos_ += static_cast<size_t>(n) * sizeof(int64_t);
        }
        return out;
    }

    size_t remaining() const
    {
        return data_.size() - pos_;
    }

    size_t checked_count(uint64_t n, size_t min_bytes_per_elem = 1) const
    {
        const size_t rem = remaining();
        if (min_bytes_per_elem > 0 && n > static_cast<uint64_t>(rem / min_bytes_per_elem))
            throw Error(msg(fn_, "truncated model blob"));
        return static_cast<size_t>(n);
    }

    void finish() const
    {
        if (pos_ != data_.size()) throw Error(msg(fn_, "unexpected trailing bytes in model blob"));
    }

  private:
    void require(size_t n) const
    {
        if (n > data_.size() - pos_) throw Error(msg(fn_, "truncated model blob"));
    }

    template <typename U> U read_le()
    {
        require(sizeof(U));
        U v = 0;
        for (size_t i = 0; i < sizeof(U); i++) {
            v |= static_cast<U>(static_cast<uint8_t>(data_[pos_ + i])) << (8 * i);
        }
        pos_ += sizeof(U);
        return v;
    }

    std::string_view data_;
    size_t pos_;
    const char *fn_;
};

inline bool has_magic(std::string_view data, const char magic[8])
{
    return data.size() >= 8 && std::memcmp(data.data(), magic, 8) == 0;
}

} // namespace east_ds

#endif
