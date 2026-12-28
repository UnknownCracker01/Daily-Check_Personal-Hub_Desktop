//! Pure safe-Rust PKZIP v2.0 archive writer (Store) and hardened reader (Store + RFC 1951 Deflate)
//! with Zip-Slip path refusal, UNIX symlink rejection, CRC-32 verification, and bounded zip-bomb caps.

use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::validators::evidence::{
    validate_zip_entry_rel_path, MAX_EVIDENCE_FILE_BYTES, MAX_STORAGE_ZIP_BYTES,
    MAX_STORAGE_ZIP_ENTRIES,
};
use std::collections::BTreeSet;

const LOCAL_FILE_SIG: u32 = 0x0403_4b50;
const CENTRAL_DIR_SIG: u32 = 0x0201_4b50;
const EOCD_SIG: u32 = 0x0605_4b50;

#[derive(Debug, Clone)]
pub struct ZipEntry {
    pub name: String,
    pub data: Vec<u8>,
}

fn read_u16_le(buf: &[u8], off: usize) -> AppResult<u16> {
    let slice = buf
        .get(off..off + 2)
        .ok_or_else(|| AppError::new(ErrorCode::StorageIntegrityFailed, "Truncated ZIP archive header."))?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32_le(buf: &[u8], off: usize) -> AppResult<u32> {
    let slice = buf
        .get(off..off + 4)
        .ok_or_else(|| AppError::new(ErrorCode::StorageIntegrityFailed, "Truncated ZIP archive header."))?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// Builds a deterministic PKZIP archive using Method 0 (Store) with CRC-32 checksums.
/// Validates every entry path against Zip-Slip before writing.
pub fn write_zip_store(entries: &[ZipEntry]) -> AppResult<Vec<u8>> {
    if entries.len() > MAX_STORAGE_ZIP_ENTRIES {
        return Err(AppError::new(
            ErrorCode::FileTooLarge,
            format!("Archive contains too many entries (max {MAX_STORAGE_ZIP_ENTRIES})."),
        ));
    }

    let mut out = Vec::new();
    let mut central_dir = Vec::new();
    let mut total_bytes: u64 = 0;
    let mut seen = BTreeSet::new();

    for entry in entries {
        let safe_name = validate_zip_entry_rel_path(&entry.name)?;
        if !seen.insert(safe_name.clone()) {
            return Err(AppError::new(
                ErrorCode::ValidationFailed,
                format!("Duplicate archive entry '{safe_name}'."),
            ));
        }
        let max_entry = if safe_name == "manifest.json" {
            10 * 1024 * 1024
        } else {
            MAX_EVIDENCE_FILE_BYTES
        };
        if (entry.data.len() as u64) > max_entry {
            return Err(AppError::new(
                ErrorCode::FileTooLarge,
                format!("Archive entry '{safe_name}' exceeds maximum allowed file size."),
            ));
        }
        total_bytes = total_bytes.saturating_add(entry.data.len() as u64);
        if total_bytes > MAX_STORAGE_ZIP_BYTES {
            return Err(AppError::new(
                ErrorCode::FileTooLarge,
                "Total Storage archive size exceeds 500 MiB cap.",
            ));
        }

        let local_offset = out.len() as u32;
        let name_bytes = safe_name.as_bytes();
        let crc = crc32fast::hash(&entry.data);
        let size = entry.data.len() as u32;

        // Local file header (30 bytes + name)
        out.extend_from_slice(&LOCAL_FILE_SIG.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes()); // version needed: 2.0
        out.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 filename flag
        out.extend_from_slice(&0u16.to_le_bytes()); // method: Store
        out.extend_from_slice(&0u16.to_le_bytes()); // mod time
        out.extend_from_slice(&0x0021u16.to_le_bytes()); // mod date (1980-01-01)
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra len
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(&entry.data);

        // Central directory header (46 bytes + name)
        central_dir.extend_from_slice(&CENTRAL_DIR_SIG.to_le_bytes());
        central_dir.extend_from_slice(&0x0314u16.to_le_bytes()); // UNIX, spec 2.0
        central_dir.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central_dir.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // method: Store
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // mod time
        central_dir.extend_from_slice(&0x0021u16.to_le_bytes()); // mod date
        central_dir.extend_from_slice(&crc.to_le_bytes());
        central_dir.extend_from_slice(&size.to_le_bytes());
        central_dir.extend_from_slice(&size.to_le_bytes());
        central_dir.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // extra len
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // comment len
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // disk start
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central_dir.extend_from_slice(&(0o100600u32 << 16).to_le_bytes()); // regular file 0600
        central_dir.extend_from_slice(&local_offset.to_le_bytes());
        central_dir.extend_from_slice(name_bytes);
    }

    let cd_offset = out.len() as u32;
    let cd_size = central_dir.len() as u32;
    let count = entries.len() as u16;
    out.extend_from_slice(&central_dir);

    // End of central directory record (22 bytes)
    out.extend_from_slice(&EOCD_SIG.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    Ok(out)
}

/// Parses and validates a PKZIP archive (Method 0 Store or Method 8 Deflate).
/// Refuses Zip-Slip traversal, UNIX symlinks, duplicate entries, CRC mismatches, and zip bombs.
pub fn read_zip_verified(archive: &[u8]) -> AppResult<Vec<ZipEntry>> {
    if archive.len() < 22 {
        return Err(AppError::new(
            ErrorCode::StorageIntegrityFailed,
            "Selected file is not a valid ZIP archive.",
        ));
    }
    if (archive.len() as u64) > MAX_STORAGE_ZIP_BYTES {
        return Err(AppError::new(
            ErrorCode::FileTooLarge,
            "Storage ZIP archive exceeds the 500 MiB maximum limit.",
        ));
    }

    // Locate EOCD record from the end (supports up to 65535-byte comment)
    let min_pos = archive.len().saturating_sub(22 + 65535);
    let mut eocd_pos = None;
    for pos in (min_pos..=archive.len() - 22).rev() {
        if read_u32_le(archive, pos)? == EOCD_SIG {
            let comment_len = read_u16_le(archive, pos + 20)? as usize;
            if pos + 22 + comment_len == archive.len() {
                eocd_pos = Some(pos);
                break;
            }
        }
    }
    let eocd_pos = eocd_pos.ok_or_else(|| {
        AppError::new(
            ErrorCode::StorageIntegrityFailed,
            "ZIP End-of-Central-Directory record not found.",
        )
    })?;

    let entry_count = read_u16_le(archive, eocd_pos + 10)? as usize;
    let cd_size = read_u32_le(archive, eocd_pos + 12)? as usize;
    let cd_offset = read_u32_le(archive, eocd_pos + 16)? as usize;

    if entry_count > MAX_STORAGE_ZIP_ENTRIES {
        return Err(AppError::new(
            ErrorCode::FileTooLarge,
            format!("ZIP archive has {entry_count} entries (exceeds cap of {MAX_STORAGE_ZIP_ENTRIES})."),
        ));
    }
    let cd_end = cd_offset
        .checked_add(cd_size)
        .filter(|&end| end <= eocd_pos)
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::StorageIntegrityFailed,
                "ZIP central directory bounds are corrupted.",
            )
        })?;

    let mut pos = cd_offset;
    let mut entries = Vec::with_capacity(entry_count);
    let mut seen = BTreeSet::new();
    let mut total_uncompressed: u64 = 0;

    for _ in 0..entry_count {
        if pos + 46 > cd_end || read_u32_le(archive, pos)? != CENTRAL_DIR_SIG {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                "ZIP central directory entry is malformed.",
            ));
        }
        let version_made_by = read_u16_le(archive, pos + 4)?;
        let method = read_u16_le(archive, pos + 10)?;
        let expected_crc = read_u32_le(archive, pos + 16)?;
        let comp_size = read_u32_le(archive, pos + 20)? as usize;
        let uncomp_size = read_u32_le(archive, pos + 24)? as u64;
        let name_len = read_u16_le(archive, pos + 28)? as usize;
        let extra_len = read_u16_le(archive, pos + 30)? as usize;
        let comment_len = read_u16_le(archive, pos + 32)? as usize;
        let ext_attrs = read_u32_le(archive, pos + 38)?;
        let local_offset = read_u32_le(archive, pos + 42)? as usize;

        let name_end = pos + 46 + name_len;
        let next_pos = name_end + extra_len + comment_len;
        if next_pos > cd_end {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                "ZIP central directory filename exceeds bounds.",
            ));
        }
        let raw_name = std::str::from_utf8(&archive[pos + 46..name_end]).map_err(|_| {
            AppError::new(
                ErrorCode::InvalidPath,
                "ZIP archive entry name is not valid UTF-8.",
            )
        })?;

        // Refuse UNIX symlinks inside ZIP archives
        let created_on_unix = (version_made_by >> 8) == 3;
        let unix_file_type = (ext_attrs >> 16) & 0o170000;
        if (created_on_unix || unix_file_type != 0) && unix_file_type == 0o120000 {
            return Err(AppError::new(
                ErrorCode::SymlinkRefused,
                format!("Symbolic link entry '{raw_name}' inside ZIP archive was refused."),
            ));
        }

        // Strict Zip-Slip & naming guard
        let safe_name = validate_zip_entry_rel_path(raw_name)?;
        if !seen.insert(safe_name.clone()) {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                format!("Duplicate entry '{safe_name}' detected inside ZIP archive."),
            ));
        }

        let max_entry = if safe_name == "manifest.json" {
            10 * 1024 * 1024
        } else {
            MAX_EVIDENCE_FILE_BYTES
        };
        if uncomp_size > max_entry {
            return Err(AppError::new(
                ErrorCode::FileTooLarge,
                format!("ZIP entry '{safe_name}' exceeds maximum allowed uncompressed size."),
            ));
        }

        // Inspect local file header
        if local_offset + 30 > cd_offset || read_u32_le(archive, local_offset)? != LOCAL_FILE_SIG {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                format!("Local header missing or corrupted for '{safe_name}'."),
            ));
        }
        let lh_name_len = read_u16_le(archive, local_offset + 26)? as usize;
        let lh_extra_len = read_u16_le(archive, local_offset + 28)? as usize;
        let data_start = local_offset
            .checked_add(30 + lh_name_len + lh_extra_len)
            .ok_or_else(|| {
                AppError::new(ErrorCode::StorageIntegrityFailed, "ZIP offset overflow.")
            })?;
        let data_end = data_start.checked_add(comp_size).ok_or_else(|| {
            AppError::new(ErrorCode::StorageIntegrityFailed, "ZIP data length overflow.")
        })?;
        if data_end > cd_offset {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                format!("ZIP entry '{safe_name}' extends beyond central directory."),
            ));
        }

        let compressed = &archive[data_start..data_end];
        let remaining_budget = MAX_STORAGE_ZIP_BYTES.saturating_sub(total_uncompressed);
        let entry_cap = max_entry.min(remaining_budget) as usize;

        let data = match method {
            0 => {
                if compressed.len() > entry_cap {
                    return Err(AppError::new(
                        ErrorCode::FileTooLarge,
                        format!("ZIP entry '{safe_name}' exceeds uncompressed size limit."),
                    ));
                }
                compressed.to_vec()
            }
            8 => inflate_rfc1951(compressed, entry_cap)?,
            other => {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    format!("Unsupported ZIP compression method {other} for '{safe_name}'."),
                ));
            }
        };

        let actual_crc = crc32fast::hash(&data);
        if actual_crc != expected_crc {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                format!("CRC-32 checksum mismatch for ZIP entry '{safe_name}'."),
            ));
        }
        total_uncompressed = total_uncompressed.saturating_add(data.len() as u64);
        entries.push(ZipEntry {
            name: safe_name,
            data,
        });
        pos = next_pos;
    }

    Ok(entries)
}

// ============================================================================
// Bounded pure-Rust RFC 1951 Deflate Inflate (handles standard external ZIPs)
// ============================================================================

struct BitReader<'a> {
    data: &'a [u8],
    byte_pos: usize,
    bit_buf: u64,
    bit_count: u32,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            byte_pos: 0,
            bit_buf: 0,
            bit_count: 0,
        }
    }

    fn ensure(&mut self, bits: u32) {
        while self.bit_count < bits && self.byte_pos < self.data.len() {
            self.bit_buf |= (self.data[self.byte_pos] as u64) << self.bit_count;
            self.byte_pos += 1;
            self.bit_count += 8;
        }
    }

    fn read_bits(&mut self, count: u32) -> AppResult<u32> {
        if count == 0 {
            return Ok(0);
        }
        self.ensure(count);
        if self.bit_count < count {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                "Unexpected end of compressed ZIP stream.",
            ));
        }
        let val = (self.bit_buf & ((1u64 << count) - 1)) as u32;
        self.bit_buf >>= count;
        self.bit_count -= count;
        Ok(val)
    }

    fn align_byte(&mut self) {
        let drop_bits = self.bit_count % 8;
        if drop_bits > 0 {
            self.bit_buf >>= drop_bits;
            self.bit_count -= drop_bits;
        }
    }

    fn read_exact_bytes(&mut self, len: usize) -> AppResult<Vec<u8>> {
        let mut out = Vec::with_capacity(len);
        for _ in 0..len {
            out.push(self.read_bits(8)? as u8);
        }
        Ok(out)
    }
}

struct HuffmanTable {
    max_bits: u32,
    /// Map of (code_len -> sorted list of (code_lsb_first, symbol))
    entries: Vec<(u32, u32, u16)>,
}

impl HuffmanTable {
    fn from_lengths(lengths: &[u8]) -> AppResult<Self> {
        let max_bits = lengths.iter().copied().max().unwrap_or(0) as u32;
        if max_bits == 0 {
            return Ok(Self {
                max_bits: 0,
                entries: vec![],
            });
        }
        if max_bits > 15 {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                "Invalid Huffman code length in compressed ZIP stream.",
            ));
        }
        let mut bl_count = [0u32; 16];
        for &l in lengths {
            if l > 0 {
                bl_count[l as usize] += 1;
            }
        }
        let mut next_code = [0u32; 16];
        let mut code = 0u32;
        for bits in 1..=15usize {
            code = (code + bl_count[bits - 1]) << 1;
            next_code[bits] = code;
        }
        let mut entries = Vec::new();
        for (sym, &l) in lengths.iter().enumerate() {
            if l > 0 {
                let len = l as u32;
                let c = next_code[len as usize];
                next_code[len as usize] += 1;
                entries.push((len, c, sym as u16));
            }
        }
        Ok(Self { max_bits, entries })
    }

    fn decode(&self, br: &mut BitReader<'_>) -> AppResult<u16> {
        let mut code = 0u32;
        for len in 1..=self.max_bits {
            let bit = br.read_bits(1)?;
            code = (code << 1) | bit;
            if let Some(&(_, _, sym)) = self.entries.iter().find(|&&(l, c, _)| l == len && c == code) {
                return Ok(sym);
            }
        }
        Err(AppError::new(
            ErrorCode::StorageIntegrityFailed,
            "Invalid Huffman symbol in compressed ZIP stream.",
        ))
    }
}

const LEN_BASE: [usize; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LEN_EXTRA: [u32; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE: [usize; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA: [u32; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];
const CL_ORDER: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

fn inflate_rfc1951(input: &[u8], max_out: usize) -> AppResult<Vec<u8>> {
    let mut br = BitReader::new(input);
    let mut out = Vec::new();

    loop {
        let bfinal = br.read_bits(1)?;
        let btype = br.read_bits(2)?;

        match btype {
            0 => {
                br.align_byte();
                let header = br.read_exact_bytes(4)?;
                let len = u16::from_le_bytes([header[0], header[1]]) as usize;
                let nlen = u16::from_le_bytes([header[2], header[3]]);
                if (len as u16) != !nlen {
                    return Err(AppError::new(
                        ErrorCode::StorageIntegrityFailed,
                        "Corrupted uncompressed block in ZIP stream.",
                    ));
                }
                if out.len().saturating_add(len) > max_out {
                    return Err(AppError::new(
                        ErrorCode::FileTooLarge,
                        "Compressed ZIP entry exceeds allowed uncompressed limit (zip-bomb protection).",
                    ));
                }
                out.extend_from_slice(&br.read_exact_bytes(len)?);
            }
            1 | 2 => {
                let (lit_tbl, dist_tbl) = if btype == 1 {
                    let mut lit_lens = vec![0u8; 288];
                    for l in &mut lit_lens[0..=143] {
                        *l = 8;
                    }
                    for l in &mut lit_lens[144..=255] {
                        *l = 9;
                    }
                    for l in &mut lit_lens[256..=279] {
                        *l = 7;
                    }
                    for l in &mut lit_lens[280..=287] {
                        *l = 8;
                    }
                    let dist_lens = vec![5u8; 32];
                    (
                        HuffmanTable::from_lengths(&lit_lens)?,
                        HuffmanTable::from_lengths(&dist_lens)?,
                    )
                } else {
                    let hlit = br.read_bits(5)? as usize + 257;
                    let hdist = br.read_bits(5)? as usize + 1;
                    let hclen = br.read_bits(4)? as usize + 4;
                    let mut cl_lens = [0u8; 19];
                    for i in 0..hclen {
                        cl_lens[CL_ORDER[i]] = br.read_bits(3)? as u8;
                    }
                    let cl_tbl = HuffmanTable::from_lengths(&cl_lens)?;
                    let total = hlit + hdist;
                    let mut lens = Vec::with_capacity(total);
                    while lens.len() < total {
                        let sym = cl_tbl.decode(&mut br)? as usize;
                        if sym < 16 {
                            lens.push(sym as u8);
                        } else if sym == 16 {
                            let prev = *lens.last().ok_or_else(|| {
                                AppError::new(ErrorCode::StorageIntegrityFailed, "Invalid Huffman repeat.")
                            })?;
                            let repeat = br.read_bits(2)? as usize + 3;
                            for _ in 0..repeat {
                                if lens.len() < total {
                                    lens.push(prev);
                                }
                            }
                        } else if sym == 17 {
                            let repeat = br.read_bits(3)? as usize + 3;
                            for _ in 0..repeat {
                                if lens.len() < total {
                                    lens.push(0);
                                }
                            }
                        } else {
                            let repeat = br.read_bits(7)? as usize + 11;
                            for _ in 0..repeat {
                                if lens.len() < total {
                                    lens.push(0);
                                }
                            }
                        }
                    }
                    (
                        HuffmanTable::from_lengths(&lens[..hlit])?,
                        HuffmanTable::from_lengths(&lens[hlit..])?,
                    )
                };

                loop {
                    let sym = lit_tbl.decode(&mut br)? as usize;
                    if sym < 256 {
                        if out.len() >= max_out {
                            return Err(AppError::new(
                                ErrorCode::FileTooLarge,
                                "Compressed ZIP entry exceeds allowed uncompressed limit (zip-bomb protection).",
                            ));
                        }
                        out.push(sym as u8);
                    } else if sym == 256 {
                        break;
                    } else {
                        let len_idx = sym - 257;
                        if len_idx >= LEN_BASE.len() {
                            return Err(AppError::new(
                                ErrorCode::StorageIntegrityFailed,
                                "Invalid length code in compressed ZIP stream.",
                            ));
                        }
                        let length = LEN_BASE[len_idx] + br.read_bits(LEN_EXTRA[len_idx])? as usize;
                        let dist_sym = dist_tbl.decode(&mut br)? as usize;
                        if dist_sym >= DIST_BASE.len() {
                            return Err(AppError::new(
                                ErrorCode::StorageIntegrityFailed,
                                "Invalid distance code in compressed ZIP stream.",
                            ));
                        }
                        let dist =
                            DIST_BASE[dist_sym] + br.read_bits(DIST_EXTRA[dist_sym])? as usize;
                        if dist == 0 || dist > out.len() {
                            return Err(AppError::new(
                                ErrorCode::StorageIntegrityFailed,
                                "Invalid LZ77 back-reference in ZIP stream.",
                            ));
                        }
                        if out.len().saturating_add(length) > max_out {
                            return Err(AppError::new(
                                ErrorCode::FileTooLarge,
                                "Compressed ZIP entry exceeds allowed uncompressed limit (zip-bomb protection).",
                            ));
                        }
                        for _ in 0..length {
                            let b = out[out.len() - dist];
                            out.push(b);
                        }
                    }
                }
            }
            _ => {
                return Err(AppError::new(
                    ErrorCode::StorageIntegrityFailed,
                    "Reserved Deflate block type encountered in ZIP stream.",
                ));
            }
        }

        if bfinal == 1 {
            break;
        }
    }

    Ok(out)
}
