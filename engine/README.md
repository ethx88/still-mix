# Bộ trộn Stillmix: hợp đồng dữ liệu và cách đo

Đây là bộ dựng **offline** bằng thư viện chuẩn Python, không phải audio callback của macOS. Khi thay đổi mix, cần dựng lại bản nghe thử. Không ghi đè nguồn âm thanh, không tải mẫu nhạc, không gửi dữ liệu ra ngoài.

## Chạy từ thư mục dự án

```sh
python3 -B -m unittest discover -s tests -p 'engine*test*.py' -v
python3 -B - <<'PY'
from engine import demo_project, render
song = demo_project()
report = render(song, "Afterglow.wav")
print(report)
PY
```

Nếu đích đã tồn tại, chọn tên khác. Mặc định Afterglow dài 10 giây, 4 ô nhịp 4/4 ở 96 BPM. Guitar dùng mô hình dây gảy; piano và bass ghép các thành phần dao động; trống kết hợp dao động và nhiễu có seed cố định. Đây là âm thanh tổng hợp để kiểm tra đường tín hiệu chứ không phải thu nhạc cụ thật.

## Giao diện Python

- `demo_project()` trả dự án mới; `validate_project(project)` kiểm cấu trúc và trả bản sao đã điền mặc định, không mở tệp.
- `inspect_wav(relative_file, asset_root=folder)` kiểm RIFF PCM 48 kHz, 1 hoặc 2 kênh, số nguyên 16/24/32 bit. Chấp nhận WAVE_FORMAT_EXTENSIBLE tương ứng. Không nhận float, MP3 hoặc sample rate khác. Từ chối đường dẫn không hợp lệ, symlink và tệp không phải regular file.
- `render(project, output, asset_root=folder)` kiểm các nguồn, kể cả nguồn mute, rồi tạo **mới** tệp WAV stereo 48 kHz PCM24. Trình gọi chọn đích tin cậy và chịu trách nhiệm giới hạn thư mục đích. Tạo tệp tạm cùng thư mục và dùng hard link để không ghi đè tệp xuất hiện trong khi dựng. Hệ thống tệp cần hỗ trợ hard link. Lỗi đầu vào hoặc I/O làm dừng dựng.
- Số track 1–16. Nhạc cụ: `guitar`, `piano`, `drums`, `bass`, `wav`. Track WAV có `file` tương đối, ví dụ `Inputs/Guitar.wav`. Tất cả bắt đầu tại 0; thời lượng đầu ra bằng `round(48000 × 240 × bars / bpm)` frame. `bars` 1–16; `bpm` 60–200, đều là số nguyên. Tệp dài bị cắt ở đích, tệp ngắn được đệm 0. Thay BPM **không** time-stretch WAV. Không nối thêm đuôi hiệu ứng sau điểm kết thúc.
- `mute` ưu tiên hơn `solo`. Khi bất kỳ solo nào bật, chỉ track solo không bị mute mới phát. `gainDb`, `masterDb` từ −60 đến +12 dB. `pan` từ −1 đến +1, mono dùng equal-power; stereo chỉ giảm kênh đối diện. `lowDb` và `highDb` từ −12 đến +12 dB điều chỉnh shelf bậc một ở 180 Hz và 4,2 kHz. `send` 0–1 gửi tín hiệu sau fader vào ba đường trễ phản hồi stereo; nếu muốn một kênh im tuyệt đối khi pan hết cỡ, đặt send = 0.
- Tín hiệu được cộng bằng float64 theo khối 8.192 frame, tín hiệu tổng được giữ trong tệp tạm (tối đa 49.152.000 byte cho 64 giây). Đo sample peak rồi chỉ giảm gain chung khi đỉnh vượt −1 dBFS. Phương pháp này giữ tương quan động, **không** đo true peak, không phải limiter hay chuẩn hóa LUFS. Lượng tử hóa cuối dùng dither TPDF có seed cố định; số 0 tuyệt đối vẫn là 0.
- Báo cáo: `prePeakDb` sau master trước bảo vệ; `overSamples` đếm từng mẫu kênh trước bảo vệ có biên độ tuyệt đối > 1; `reductionDb` là số dB giảm; `clippedSamples` đếm mẫu phải chặn khi lượng tử; `peakDb` đo trên PCM cuối. Giá trị dB của im lặng là `null`. `peaks` gồm 96 đỉnh hai kênh theo thời gian, biên độ 0–1. `tracks[]` cho biết đỉnh sau EQ và pan trước hiệu ứng, cùng số frame gốc, phần cắt và đệm.

## Đối chiếu bản demo

Hai lần dựng liên tiếp trên cùng môi trường Linux cho dữ liệu PCM và báo cáo trùng nhau. Đo độc lập bằng ffprobe và FFmpeg trên Afterglow: 480.000 frame stereo PCM24, đúng 10 giây, −18,7 LUFS tích hợp, true peak khoảng −3,6 dBTP. Đây chỉ là số đo của bản mẫu. Bộ kiểm thử so đầu vào stereo 24 bit ở gain 0 dB với đầu ra không hiệu ứng: sai khác tối đa 1 đơn vị lượng tử sau dither. Chưa kiểm tra bằng tai trên Mac, độ trễ khi nghe trực tiếp, hoặc tương đương bit giữa các kiến trúc CPU.

```sh
ffprobe -v error -show_entries stream=codec_name,sample_rate,channels,bits_per_sample,duration_ts,duration -of json Afterglow.wav
ffmpeg -hide_banner -nostdin -i Afterglow.wav -filter:a ebur128=peak=true -f null -
```
