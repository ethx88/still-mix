# Stillmix · Công việc

- **Hiện tại:** Stillmix 0.1.141 không ghi nháp tên kênh hợp lệ chỉ khác cách mã Unicode tương đương canonical, giữ chuỗi gốc/bản nghe thử. Giữ 0.1.140 thêm Esc hủy nháp tên kênh theo tiêu điểm, giữ Enter/Lưu và composition; các thay đổi .131–.139 ghi ở các mục kiểm dưới. Giữ 0.1.130 xác nhận riêng trước khi gỡ kênh WAV không thể hoàn tác, giữ đúng tên/tệp/số kênh và khóa ý định đã cũ; giữ 0.1.129 chặn Đặt lại pan/EQ/vang đã trung tính, giữ cảnh báo xuất đoạn chưa xác nhận và không gửi POST thừa; giữ 0.1.128 thêm nhập gain Master theo số thập phân, giữ fader, Nén nhẹ, phạm vi −60 đến +12 dB và lịch sử, không đổi DSP/quyền; giữ 0.1.127 thêm nhập mốc Cắt clip theo mẫu nguyên của nguồn đã quy đổi 48 kHz, giữ nhập giây, bản nháp theo kênh/đơn vị và xác nhận cặp mốc; giữ 0.1.126 mở Tua đầu clip WAV đã xác minh phủ cả bản phối, tách điều kiện đọc/tua khỏi điều kiện xuất đoạn (vẫn không xuất đoạn toàn bài), giữ transport và hủy cue trễ; giữ 0.1.125 thêm lọc tên WAV cục bộ trong danh sách đã có, giữ tên gốc/thứ tự chọn, báo và khóa nhập nhóm khi còn lựa chọn ngoài bộ lọc; giữ 0.1.124 thêm Tua đầu clip WAV đã xác minh theo mốc đặt mẫu 48 kHz, giữ transport và không tự ghi/dựng; giữ 0.1.123 giữ khung hiển thị và tắt Tự theo khi bắt đầu nhấn Xuất đoạn trên thanh khung; hủy không tạo tệp, kích hoạt chỉ nhận nhấn cuối khi đang Tự theo yêu cầu nhấn lại; giữ 0.1.122 thêm Tự theo tùy chọn theo trang khi phát bản nghe thử trong khung phóng, mặc định tắt, thao tác thủ công tắt, không tua/ghi/tự dựng; giữ 0.1.121 thêm phím tắt Hoàn tác/Làm lại ở Dòng thời gian và Bàn mix, giữ undo văn bản và khóa đồng bộ; giữ 0.1.120 thêm Chép/Dán năm thiết lập mix giữa kênh trong Bàn mix, không đổi định tuyến, vị trí hay quyền; giữ 0.1.119 thêm nhập âm lượng kênh theo 0,1 dB, giữ thanh bước 0,5 dB và lệnh mix hiện có. Giữ .118 cho xuất đúng khoảng đã xác minh của WAV đang chọn từ Dòng thời gian; đây là đoạn bản phối theo Tắt tiếng/Solo, không phải stem riêng. Giữ nhập cặp fade .117 và vị trí tuyệt đối .116, không nới quyền hoặc đổi DSP. Giữ tối ưu detector Nén nhẹ .115, Room .114, EQ đơn .113, lớp kiểm lỗi xuất đoạn .112, đỉnh nguồn .111, cảnh báo mất phản hồi .110, bản nghe thử/master/số đo và quyền MCP.
- **Phạm vi hồi quy:** Tắt tiếng vẫn ưu tiên, ngoài bản phối vẫn hiện hướng dẫn riêng, lỗi đọc còn nguyên. Không tự đọc, không đổi sóng nguồn, tệp âm thanh, định tuyến hoặc quyền MCP. Gỡ kênh vẫn báo trước mất chỉnh sửa; xuất đoạn vẫn giữ phạm vi bản phối hiện tại.
- **Tiếp theo trên cloud:** Đã kiểm CPU riêng detector Nén nhẹ dưới chân knee với quiet/dense/transition/bypass; giữ số liệu nhiễu, không suy từ đường này đến toàn lượt dựng hay thiết bị. Đã kiểm CPU riêng đường Room trước kích hoạt với đối chứng aux có tín hiệu, EQ/nén, vang đuôi và không Room; tiếp tục giữ hồ sơ đo, không tối ưu nếu chưa có ích lặp được. Đã đo CPU EQ một dải với đối chứng hai dải/EQ phẳng; giữ hồ sơ đo dao động, không tối ưu đường khác nếu chưa có bằng chứng. Đã kiểm đường đọc sóng nguồn dài với nguồn nhiều khối 0 và đối chứng dày/đoạn ngắn. Kiểm các thao tác dựng còn gây nhầm kênh hoặc sai mốc mẫu; đã kiểm lỗi đích đoạn WAV trước/sau liên kết và dọn tạm; kiểm thêm lỗi thiết bị hoặc đường dẫn đích khác khi có chứng cứ; đã kiểm mất/phản hồi muộn của đoạn, mở lại dự án và đổi nguồn cùng tên khi dịch vụ đóng. Giữ Inputs/; không bật bộ chọn WAV khi chưa giới hạn được lượng đọc trước khi cấp phát.
- **Chờ máy Mac:** Chưa xác minh bản native, hộp thoại chọn tệp, VoiceOver hay phát qua thiết bị thật.

## Đã hoàn thành trong 0.1.0
- [x] Mixer offline, dự án demo guitar/piano/trống/bass tổng hợp, WAV stereo 48 kHz/24-bit.
- [x] Giao diện NSH: chỉnh track và master, dựng bản nghe thử, waveform từ số đo, gửi lệnh playback, xuất file.
- [x] Nhập stem PCM WAV 48 kHz từ Inputs/ của dự án và gỡ track không xóa tệp nguồn.
- [x] Ba mục PRD, nhật ký và công việc trong app.
- [x] Skill, MCP stdio mặc định chỉ đọc, kiểm chỉnh/xuất với quyền tách riêng.
- [x] Kiểm Linux engine, dịch vụ, cầu nối và NSH headless.

## Tiếp theo
- [ ] Thử native macOS: mở cửa sổ, phát/seek qua thiết bị thật, thay đổi đầu ra và đóng ứng dụng.
- [x] 0.1.3: tạo dự án trống khi chọn rõ thư mục mới; dẫn tới thao tác thêm stem đầu tiên.
- [x] 0.1.1: chuyển WAV 44,1/96 kHz → 48 kHz đã kiểm tra trên Linux.
- [x] 0.1.2: tăng tốc đổi tần số tùy chọn khi Python đã có NumPy; giữ mặc định không cần cài thêm.
- [x] Kiểm khả thi bộ chọn WAV trên Web với NSH 0.9.0: mỗi tệp được đọc toàn bộ trước khi ứng dụng nhận dữ liệu, kể cả khi chỉ đọc lát 44 byte; giới hạn theo từng tệp, không phải cả nhóm. Chưa bật tính năng hay thêm quyền.
- [ ] Chỉ xem xét lại chọn WAV khi có giới hạn theo cả nhóm trước khi đọc hoặc đường sao chép theo khối, kiểm hủy và lỗi mà không thay WAV đã có. Hộp chọn native chưa được xác minh.
- [x] 0.1.4: đặt vị trí bắt đầu cho clip WAV và kiểm cùng bản xuất.
- [x] 0.1.5: kiểm fade đầu/cuối WAV qua NSH, dịch vụ và tệp đã giải mã.
- [x] 0.1.6: đo đường xuất không dựng lại bản nghe thử còn khớp, kiểm sao chép độc lập và dựng mới khi đầu vào thay đổi.
- [x] 0.1.7: ghi rõ đồng hồ đỉnh mẫu dBFS, có lệnh đọc true peak tùy chọn với FFmpeg.
- [x] 0.1.8: chọn và thêm nhiều WAV cùng lúc trong Inputs/; dự án không đổi nếu một tệp trong nhóm không đạt.
- [x] 0.1.9: kiểm cắt phần đầu/cuối clip WAV không phá nguồn.
- [x] 0.1.10: kiểm đóng giữa lúc dựng WAV, giữ bản xuất cũ.
- [x] 0.1.11: kiểm dung lượng trước khi dựng WAV hoặc sao chép bản nghe thử.
- [x] 0.1.12: kiểm giới hạn 64 ô nhịp với tín hiệu ở cuối, chính xác số mẫu và biên đọc WAV.
- [x] 0.1.13: hoàn tác/làm lại chỉnh mix trong phiên; kiểm WAV khôi phục đúng từng byte và không ghi đè thay đổi từ MCP.
- [x] 0.1.14: phóng dạng sóng trái/phải từ PCM thật; kiểm đầu, cuối, tua, lỗi và tệp nghe thử hết hiệu lực.
- [x] 0.1.15: Nén nhẹ cho Master, kiểm WAV tắt nén trùng từng byte, kiểm mẫu bật nén và luồng NSH/HTTP/MCP.
- [x] 0.1.16: đo LUFS và true peak theo yêu cầu trên WAV vừa xuất; kiểm xung mép, tệp không đổi và loại kết quả cũ.
- [x] 0.1.17: phân biệt đuôi clip WAV vượt bản phối với cắt có chủ đích, kiểm thời lượng theo mẫu sau đổi tần số.
- [x] 0.1.18: ước tính trước phần đuôi clip vượt bản phối từ metadata WAV, không quét âm thanh; kiểm thay nguồn cùng revision.
- [x] 0.1.19: màn Dựng đa track mặc định, thước và playhead chung, giữ Bàn mix riêng, chọn và chỉnh kênh thật.
- [x] 0.1.20: kéo ngang WAV bằng hình xem trước cục bộ, tùy chọn bám phách và một lần Undo cho mỗi lượt kéo.
- [x] 0.1.21: cắt mép WAV trực tiếp, hoàn tác một lần cho mỗi lượt, không nhầm mép bài với mép clip.
- [x] 0.1.22: hiển thị dạng sóng PCM gốc theo yêu cầu cho clip WAV đang chọn, không quét khi chỉ tua.
- [x] 0.1.23: phóng quanh clip ngắn, dịch vùng xem và tua/cắt đúng mốc trên timeline dài.
- [x] 0.1.24: đọc dạng sóng nguồn của clip được chọn đến 40 giây bằng cực trị mẫu PCM nguyên.
- [x] 0.1.25: hiện đường fade đã áp dụng của clip WAV trên timeline, không đổi sóng nguồn.
- [x] 0.1.26: xuất đoạn đang xem từ bản nghe thử hợp lệ, giữ đúng mẫu và giữ bản xuất toàn bài.
- [x] 0.1.27: đối chiếu tối đa bốn dạng sóng đã đọc trong cùng bản nghe thử, kiểm chi phí thao tác khi tua và bỏ dữ liệu cũ khi thay WAV.
- [x] 0.1.28: tua đến đầu vùng đang xem, giữ trạng thái phát và phân biệt với Lặp cả bài. Kiểm lệnh tua và đối chiếu PCM xuất đoạn trên Linux.
- [x] 0.1.29: chọn kênh liền kề bằng ↑/↓ khi đang ở tên kênh hoặc thân clip. Kiểm cuộn dọc qua 16 kênh và giữ vùng thời gian trên NSH Web/Linux.
- [ ] Trên Mac, kiểm điều hướng bằng bàn phím và VoiceOver khi đổi kênh, gồm thông báo tên kênh và vùng thời gian sau khi thu/phóng.
- [ ] Lặp A/B trên Mac: cần trình phát có điểm đầu và cuối theo mẫu, đo sai lệch, khoảng hở và tiếng tách giữa vòng lặp trên thiết bị thật. Không dùng hẹn giờ JavaScript.
- [ ] Đo độ trễ phát, cuộn và dựng trên Mac với nhiều kênh WAV. Chưa tự động đọc hàng loạt hoặc tăng số dạng sóng giữ lại.
- [ ] Đối chiếu bằng tai trên thiết bị thật, đo độ trễ và xem xét tùy biến ngưỡng/tỉ lệ sau khi có phản hồi.
- [ ] Đo engine nghe trực tiếp và thêm MIDI/nhạc cụ, thu input, nén và giới hạn true-peak có kiểm thử.
- [ ] Build Mac trên máy sạch, ký, notarize và kiểm tra thực tế trước khi gọi là bộ cài.
- [x] 0.1.30: so PCM24 đúng dấu, đầu ra nguyên byte và RAM cho 16 stem; ghi giới hạn resample và macOS.
- [x] 0.1.31: dựng khối im lặng đúng byte và kiểm lại thông báo xuất đoạn khi nguồn thay đổi.
- [x] 0.1.32: giữ vùng đang xem khi đổi qua lại giữa Dòng thời gian và Bàn mix, kiểm đồng hồ và tình trạng bản nghe thử.
- [x] 0.1.33: xuất đoạn WAV theo ô nhịp độc lập với khung phóng, đối chiếu từng byte PCM và xác minh số đo master không đổi.
- [ ] Trên Mac, kiểm nhập số, Tab, VoiceOver và vùng xuất trong cửa sổ 1024 × 660.
- [ ] Trên Mac, kiểm chuyển hai màn hình nhiều lần khi đang phát, đo gián đoạn âm thanh nếu có.
- [x] 0.1.34: khi đổi màn hình, đưa hàng kênh đang chọn vào khung một lần; kiểm 12 kênh, cuộn tay và không ghi dự án.
- [ ] Trên Mac, kiểm đổi màn hình nhiều kênh bằng chuột và bàn phím; đo cuộn và xác nhận VoiceOver không bị ngắt.
- [x] 0.1.35: Vừa clip và Mốc WAV hiển thị hàng đang chọn trên timeline hẹp; kiểm khi đã đúng mức phóng và sau cuộn tay, không ghi dự án.
- [x] 0.1.36: cho gỡ kênh WAV đang liên kết nhưng không hiện trong danh sách; không tự xóa nguồn hoặc thay bản xuất cũ.
- [x] 0.1.37: cảnh báo trước khi dựng nếu nguồn WAV đã xác minh không còn mẫu ở điểm cắt; không suy từ mức tín hiệu hoặc thay đầu ra.
- [x] 0.1.38: chỉ rõ số kênh cần sửa clip rỗng và tránh nhắc Bỏ cắt khi đang chọn nhầm kênh.
- [x] 0.1.39: nghe thử nhanh từ master hợp lệ; kiểm đúng byte, báo cáo, đoạn xuất, hủy và khi nguồn thay đổi.
- [x] 0.1.40: ghim số và tên kênh trong bảng chỉnh; kiểm cửa sổ tối thiểu 16 kênh, tên trùng và điều hướng bàn phím.
- [x] 0.1.41: nhãn clip ngắn tự rút gọn theo độ rộng, giữ biên mẫu và cách chọn, kéo, cắt.
- [x] 0.1.42: đóng gói PCM24 theo khối, đối chiếu đủ mã có dấu, WAV/báo cáo và đo CPU bước mã hóa.
- [x] 0.1.43: phân biệt nhãn Mute/Solo khi trùng tên và xác nhận lệnh đúng kênh.
- [x] 0.1.44: giữ đuôi tên WAV dài, kiểm Unicode và thử lại nhóm nhập không ghi dở.
- [x] 0.1.45: giảm lệnh vẽ không cần thiết khi cuộn 16 kênh; kiểm ảnh, thao tác và đọc dữ liệu không đổi.
- [x] 0.1.46: báo tệp nguồn không còn trong danh sách khi đủ bằng chứng, giữ nguyên xác thực và thứ tự nhập.
- [x] 0.1.47: giữ tâm mẫu khi đổi mức phóng, kiểm đảo chiều, biên bài và mốc xuất.
- [x] 0.1.48: đối chiếu nhãn phách với biên mẫu trên thước, kiểm BPM lẻ và giữ nguyên lệnh tua/xuất.
- [x] 0.1.49: bấm tên kênh trong Bàn mix chuyển focus đến đúng kênh, kiểm lệnh Mute và đồng bộ nền với 16 kênh.
- [x] 0.1.50: giữ ô nhịp khi xuất toàn bài hoặc đo LUFS trên cùng bản nghe thử; kiểm hủy nháp khi danh tính đổi hoặc tác vụ bị ngắt.
- [x] 0.1.51: bỏ cộng khung im lặng sau EOF của WAV không EQ/vang; đo ca 16 stem ngắn, hai đối chứng và so WAV/báo cáo.
- [x] 0.1.52: giữ thông báo xuất lại sau lần đồng bộ xác nhận bản WAV cũ mất hiệu lực, không tự thử lại hoặc đổi quyền đo.

- [x] 0.1.53: hủy thao tác gain/pan cũ khi đổi kênh, màn hình, phiên bản dự án hoặc đồng bộ; đối chiếu với cầu nối và WAV thật từ dữ liệu tổng hợp.
- [x] 0.1.54: giữ tiêu điểm khi lưu bước phím tại thanh gain/pan trên NSH Web; kiểm Tab và đổi kênh trong lúc chờ, giữ khóa chống ghi nhầm.
- [ ] Kiểm thao tác tương tự với NSH native macOS và VoiceOver; bản Web không xác nhận hành vi native.

- [x] 0.1.70: kiểm Chromium công bố trạng thái bật/tắt thực của nút Lặp cả bài trong hai màn chỉnh nhạc; không đổi nút native hay logic phát.

- [x] 0.1.71: kiểm phản hồi thêm nhiều WAV khi đổi màn hình và chọn kênh khác; giữ thứ tự và thiết lập cũ, chỉ ghi một lần mỗi lượt.
- [x] 0.1.72: kiểm bàn phím và trạng thái trợ năng của Nén nhẹ trên Web, cùng WAV và phép đo đỉnh mẫu/true peak. Nhánh native không đổi.
- [x] 0.1.73: kiểm phản hồi muộn khi thêm một WAV, kênh mới đúng tệp và không đổi kênh đã chọn sau khi rời màn nhập.

- [x] 0.1.74: phân biệt các kênh trùng tên có phần cuối ngoài bản phối, giữ nguyên cách tính phần dư và cách hiển thị tên duy nhất.

- [x] 0.1.75: nhắc hạ âm lượng Master, xuất lại và đo nếu true peak của đúng bản xuất vượt 0 dBTP. Không đổi âm thanh hoặc phép đo.

- [x] 0.1.76: xác minh lại trạng thái khi mất phản hồi lưu mix, giữ đếm revision, tệp nguồn và các bản xuất cũ.

- [x] 0.1.77: bảo vệ dạng sóng đã đọc khi chọn clip ngoài bài; phân biệt với clip còn một phần trong bài.

- [x] 0.1.78: giữ các dạng sóng đã xác minh trong lúc đồng bộ nền và đọc thêm, vẫn loại kết quả nếu nguồn hoặc đoạn không còn khớp.

- [ ] Đo trực tiếp riêng kênh trái/phải khi phát; thanh Master hiện tại chỉ tóm tắt mẫu cao nhất của bản dựng hợp lệ.

- [x] 0.1.80: kiểm thực trên Web phím Esc trong khi giữ thân và mép clip, cuộn, cùng lượt kéo và Hoàn tác hợp lệ sau khi hủy.

- [x] 0.1.81: xác minh một lần khi sao chép đường dẫn WAV, không gửi bất kỳ lệnh ghi hoặc đo nào.

- [x] 0.1.82: đối chiếu xác nhận/lỗi sao chép khi xuất master mới cùng revision hoặc chuyển màn hình.

- [x] 0.1.83: lỗi mở xác nhận đúng WAV nguồn vắng mới nêu số kênh và hướng dẫn khôi phục; không đổi tệp hoặc tự thử lại.

- [x] 0.1.84: chỉ bỏ cảnh báo thiếu đúng nguồn đã hết hiệu lực sau đồng bộ nền, giữ riêng các lỗi khác.

- [x] 0.1.87: kiểm thư mục trống, tên WAV dài ngoài giới hạn, Làm mới có tên phù hợp và hướng dẫn nguồn đã liên kết.

- [x] 0.1.88: hướng dẫn đúng định dạng khi thêm một hoặc nhiều WAV; kiểm nhóm int32 + float32 bị chặn nguyên nhóm và thêm lại int32 do người dùng bấm.

- [x] 0.1.89: giữ điểm bấm thước cuối trong lần xác minh của Tua đầu vùng và hủy ý định cũ khi không còn đúng lượt mở, vùng hoặc bản nghe thử.

- [x] 0.1.90: phân biệt đỉnh mẫu toàn bản dựng trên Master với đồng hồ trực tiếp và true peak; không đổi PCM hay phép đo.

- [x] 0.1.91: phân biệt thân clip trùng tên bằng số kênh trên Dòng thời gian, không ghi dự án khi điều hướng hoặc đổi xử lý WAV.

- [x] 0.1.92: phân biệt chỉ báo đỉnh mẫu từng kênh trùng tên trong Bàn mix; không đổi WAV hay phép đo.

- [x] 0.1.98: nhắc phạm vi Solo khi xuất WAV toàn bài; kiểm giao diện nhỏ/rộng, trạng thái chờ lưu, Tắt tiếng và Hoàn tác, so WAV và tệp nguồn trước/sau.

- [x] 0.1.99: Enter ở cả hai ô Cắt clip áp dụng cặp mốc qua cùng điều kiện với Lưu; kiểm WAV từng byte và kiểm các ca không được ghi.

- [x] 0.1.100: giải thích vang stereo khi pan hết một phía, so WAV có dấu và kiểm lời nhắc theo kênh/vùng chỉnh; không đổi DSP hoặc quyền.

- [x] 0.1.101: nhóm cùng tên tệp nhưng gỡ theo ID kênh, kiểm bàn phím, xung đột và WAV/master cũ; không đổi quyền hoặc DSP.

- [x] 0.1.102: nhập tempo nguyên trực tiếp, kiểm Enter/Lưu, nháp lỗi/cũ/hủy, Hoàn tác và WAV cùng thông số; giữ nút +/− và số ô nhịp.
- [ ] Kiểm thao tác nhập BPM, tiêu điểm bàn phím và VoiceOver trên NSH native macOS ở cửa sổ tối thiểu; không suy từ kiểm Web.

- [x] 0.1.103: nudge 1 mẫu đúng kênh, kiểm mốc 0, cuối bài, Hoàn tác và WAV đã xuất.
- [ ] Kiểm tiêu điểm và thao tác nudge từng mẫu trong NSH native macOS; không suy từ kiểm Web.

- [x] 0.1.104: đổi tên đúng ID, Unicode/nháp lỗi, Hoàn tác, xác thực local, MCP không có quyền; kiểm WAV và master cũ.
- [ ] Trên Mac, kiểm nhập tên tiếng Việt, IME, tiêu điểm và VoiceOver native.

- [x] 0.1.105: nhập khoảng mẫu chính xác để xuất đoạn, kiểm một mẫu ở đầu/cuối, qua biên ô/khối, nháp lỗi, bận, preview mới cùng revision, WAV có dấu và master/số đo cũ.
- [ ] Trên Mac, kiểm nhập mốc mẫu, tiêu điểm và VoiceOver ở màn Bản xuất.

- [x] 0.1.106: bỏ phép cộng của kênh WAV EQ phẳng sau hết mẫu dù có send, giữ Room chạy toàn bản phối, kiểm các điểm vang có dấu, EQ khác 0, cắt/mờ/đổi tần số và hủy; đo A/B trên Linux và so WAV/báo cáo.
- [ ] Trên Mac, đo cùng bộ fixture nhiều stem ngắn có vang, tách thời gian dựng khỏi độ trễ phát thiết bị.

- [x] 0.1.107: kiểm vùng FIR đúng bằng 0 theo từng kênh ở 44,1/96 kHz, giữ đọc/pha/overlap/cắt/mờ, PCM có dấu và dither; kiểm nguồn ngắn, biên và lỗi NumPy phải tính lại cả hai kênh, đo A/B offline với nguồn nhiều stem có khoảng 0.
- [ ] Trên Mac, đo bộ fixture đổi tần số có khoảng 0 trên cùng thiết bị; tách thời gian dựng khỏi độ trễ phát. Không suy từ đo Linux.

- [x] 0.1.108: mất kết nối ẩn số đo, waveform và lời mời tua chưa xác minh; lần Đồng bộ hợp lệ không tự dựng, ghi hay phát. Mở lại cùng revision không kế thừa chứng nhận bản xuất hoặc Hoàn tác của phiên đã đóng.

- [x] 0.1.109: phân biệt mono pan và stereo balance, kiểm WAV bất đối xứng, nhiều Solo gồm kênh bị Tắt tiếng, gain, Hoàn tác/Làm lại và đoạn có mẫu đúng 0 vì stereo balance giữ phía im.

- [x] 0.1.110: kiểm mất phản hồi sau khi đã lưu đoạn mới và trước khi dịch vụ nhận; Đồng bộ không nhận nhầm đoạn, giữ cảnh báo kiểm Exports/, phân biệt đoạn cũ đã xác minh, phản hồi đến muộn, xung đột 409 và lần xuất mới chủ động.

- [x] 0.1.111: kiểm tối ưu khối PCM nguồn im tuyệt đối với mọi độ rộng có dấu; đối chiếu 576 cột, số khối/byte/kiểm hủy, giới hạn 40 giây, lỗi đọc ngắn, CPU đối chứng A/B và A/A, nguồn/master/preview không đổi.

- [x] 0.1.112: phân biệt quyền ghi/dung lượng đã xác định và lỗi I/O chưa rõ trước liên kết, trùng tên không ghi đè; giữ cảnh báo kiểm Exports/ sau liên kết thiếu chứng nhận; giữ lỗi chứng nhận bản nghe thử nếu dọn tạm cũng lỗi, đối chiếu PCM/master/số đo/nguồn và lần xuất lại chủ động.

- [x] 0.1.113: kiểm dải EQ đơn, giữ công thức và trạng thái dải hoạt động, đối chiếu hai dải/EQ phẳng, sample-rate khác, cắt/mờ/Room/nén/giới hạn đỉnh và hủy; đo CPU đường EQ khi dựng offline đối chứng A/B/A/A, kiểm WAV có dấu và điều khiển EQ/Hoàn tác qua Web thật.
- [ ] Trên Mac, đo CPU đường EQ cùng fixture và tách độ trễ phát qua thiết bị; không suy từ đo offline Linux.

- [x] 0.1.114: kiểm khối aux chính xác 0 trước lần gửi khác 0 đầu tiên, giữ signed zero, đồng hồ và feedback, mẫu khác 0 dù rất nhỏ, đối chiếu các đường dense/anti-phase/cắt/fade/EQ/nén và hủy; đo CPU Room đối chứng A/B/A/A và kiểm WAV khi đặt clip/Hoàn tác qua Web thật.
- [ ] Trên Mac, đo cùng fixture có khoảng trước gửi vang và đoạn có feedback; không suy từ CPU offline Linux đến phát trực tiếp.

- [x] 0.1.115: kiểm cửa sổ 5 ms của Nén nhẹ dưới chân knee, signed zero/tiny, ranh giới ngưỡng, gain, chuyển tiếp và release trở về 0, giữ detector/đồng hồ/PCM, đối chứng A/B/A/A và hủy; ca nghiệm thu Bật/Hoàn tác/Làm lại qua Web thật.
- [ ] Trên Mac, đo cùng fixture Nén nhẹ quiet/dense/chuyển tiếp, tách CPU đường detector khỏi toàn lượt dựng và độ trễ phát qua thiết bị.


- [x] 0.1.116: nhập mốc mẫu 48 kHz trực tiếp vào kênh WAV, kiểm số nguyên ngoài lưới/đầu/cuối bài, cứu vị trí cũ ngoài bài, nháp lỗi/cũ/hủy, Tab/Esc, Enter/Lưu, giữ các bước nudge và Hoàn tác/Làm lại; so WAV có dấu, mốc mẫu, nguồn/master cũ qua Web thật.
- [ ] Trên Mac, kiểm tiêu điểm, Escape, nhập số trực tiếp và VoiceOver của Vị trí ở cửa sổ nhỏ; không suy từ Web.

- [x] 0.1.117: nhập nguyên cặp fade 48 kHz, một lần Lưu/Hoàn tác/Làm lại; kiểm giới hạn 0/1/48000, phần clip ngắn hơn yêu cầu, overlap sau cắt, hủy/sai/cũ/đổi kênh/màn, giữ thanh trượt và nguồn/master cũ, oracle PCM có dấu.

- [x] 0.1.118: xuất đoạn bản phối trực tiếp theo clip WAV đã dựng; khoảng mẫu nửa mở, trim/EOF một mẫu, clip tắt tiếng/kênh khác/Solo, đổi chọn và phóng khi đang xuất, nháp/cũ/rỗng/ngoài bài/toàn bài không được xuất qua nút này. Kiểm PCM đoạn đúng lát của preview, master và nguồn cũ giữ nguyên.

- [x] 0.1.119: nhập dB chính xác cho đúng kênh, kiểm dấu phẩy/chấm, phạm vi, giá trị gốc mịn hơn, giữ nguyên nếu không ghi, hủy/nháp cũ/đổi kênh và giữ phím khi chờ; Hoàn tác/Làm lại, giữ gain kênh khác/nguồn/master và kiểm PCM có dấu qua Web thật.
- [ ] Trên Mac, kiểm IME, phím Escape và focus/VoiceOver ô dB; không suy từ Web.

- [x] 0.1.120: kiểm bản chép năm giá trị mix tại revision, đúng ID nguồn/đích trùng tên, không ghi khi chép/cùng kênh/cùng thiết lập, hủy bản chép khi rời Bàn mix hoặc danh tính nguồn/dự án không còn khớp, kiểm nội dung dự án đổi tại cùng revision so với lần đọc media-only; kiểm giữ lệnh dán khi đổi chọn lúc chờ, Hoàn tác/Làm lại, giữ M/S/tên/nguồn/mốc/cắt/fade và master cũ; đối chiếu WAV và PCM có dấu.
- [ ] Trên Mac, kiểm thao tác chuột/phím và VoiceOver Chép/Dán mix trong cửa sổ nhỏ, không suy từ Web.


- [x] 0.1.121: kiểm phím tắt Hoàn tác/Làm lại dùng cùng lịch sử mix hiện có, đúng ID khác kênh đang chọn, không lặp khi giữ phím trong/sau xác nhận, không ghi trong ô nhập hay ngoài hai màn chỉnh, nút cũ vẫn hoạt động, nhãn trợ năng và giữ nguồn/master cũ, so từng mẫu WAV thật.
- [ ] Trên Mac, kiểm phím Command+Z/Command+Shift+Z, tooltip, focus menu/ô nhập và VoiceOver native; không suy từ Web. Tooltip chưa thấy hiển thị trong ca Web; khóa đồng bộ có thể trả focus về BODY.
- [x] 0.1.122: kiểm Tự theo trang của Dòng thời gian, mặc định tắt, biên mẫu và trang cuối, thao tác thủ công/drag, tạm dừng/chờ đọc lại, rời màn và thay bản nghe thử, không tự tua/ghi/đổi engine. So WAV thật, nguồn và bản xuất trước.

- [x] 0.1.123: kiểm giữ trang khi bắt đầu nhấn Xuất đoạn trong Tự theo; giữ khoảng nhìn thấy trong lúc đầu phát vượt trang, nhả ngoài không tạo tệp, lần kích hoạt chỉ nhấn cuối yêu cầu nhấn lại nếu cần; đối chiếu WAV nửa mở 48 kHz, bản dựng, nguồn, master và số yêu cầu.

- [x] 0.1.124: kiểm Tua đầu clip WAV ở vị trí lệch mẫu/trim, tên kênh trùng, giữ play/pause/loop, hủy đọc trễ khi chọn lại/rời màn/Dừng/preview đổi hoặc thước mới, cue khung và xuất đoạn không đổi, hai cỡ giao diện và PCM/nguồn/master trước.

- [x] 0.1.125: kiểm lọc tên WAV (NFC/NFD/ASCII), danh sách 256/257 và cảnh báo liên kết ngoài danh sách, rỗng/xóa lọc, nhập nhóm nguyên tên/thứ tự, giới hạn và chặn nhập tệp đang ẩn; kiểm compact/wide và đối chiếu WAV/nguồn.

- [x] 0.1.126: kiểm clip WAV đủ 480000 mẫu và ngắn hơn đúng một mẫu, tua đầu clip ở phát/tạm dừng/dừng, giữ khung thủ công và cue vùng, không xuất đoạn toàn bài, xác minh trễ bị hủy khi chọn lại/thước/Dừng/preview đổi, cả hai kích thước và PCM/nguồn/master.

- [x] 0.1.127: kiểm nhập mốc cắt theo mẫu nguồn quy đổi 48 kHz, giữ giây, biên 0–8640000, đến trống/0, đoạn một mẫu, đổi đơn vị/nháp theo kênh, Hoàn tác/Làm lại, bộ kiểm nguồn hiện hành, PCM và master ở hai kích thước.
- [x] 0.1.128: kiểm Master dB thập phân ngoài lưới bước 0,5 dB, nguyên mức gốc, biên đúng/biên viết vượt dù số máy làm tròn, nháp hủy/khóa cũ/giữ phím khi chờ, màn và kênh độc lập, Hoàn tác/Làm lại; cùng thiết lập qua dịch vụ cũ và UI mới, đối chiếu PCM24 có dấu, master cũ/nguồn và bố cục hai cỡ.
- [ ] Trên Mac, kiểm thao tác Master dB, tiêu điểm, Escape/IME và VoiceOver ở cửa sổ tối thiểu; không suy từ Web/Linux.
- [x] 0.1.129: kiểm bản xuất đoạn đã công bố nhưng mất phản hồi, Đồng bộ giữ lời nhắc kiểm Exports/; nút Đặt lại trung tính không gửi lệnh và giữ nguyên xác nhận, bản xuất, nguồn, revision, lịch sử. Kiểm từng tham số khác 0 dù hiển thị làm tròn, Bàn mix hai kích thước, click/Tab của nút tắt và đặt lại thực/Hoàn tác/Làm lại; đối chiếu WAV24 có dấu và hai khoảng mẫu.

- [x] 0.1.130: kiểm thao tác gỡ không thể hoàn tác ở Nguồn WAV, hai kênh trùng tên/chung tệp, đường hàng đơn và hàng ngoài danh sách; mở/Hủy/Esc/bấm nền không ghi, chỉ xác nhận đúng ID, hộp cũ bị khóa khi revision/đích đổi, xung đột không tự thử lại, tiêu điểm bàn phím và hai kích thước. Kiểm master đã lưu, nguồn và các mẫu PCM có dấu của cùng thiết lập; không đổi DSP, API hoặc quyền.
- [ ] Trên Mac, kiểm tiêu điểm và ngôn ngữ VoiceOver của hộp xác nhận Gỡ kênh, đóng bằng Esc và nút Hủy; không suy từ Web/Linux.


- [x] 0.1.131: kiểm nút Sao chép đường dẫn đoạn WAV riêng Master, đúng chứng nhận do phiên phát hành kể cả khi đường dẫn xuống dòng, mỗi lượt thành công đọc 1 GET, không POST; click/Tab→Enter và Ctrl+V thật, giữ sentinel khi đọc trễ rồi rời/quay lại màn, đoạn đổi/mất phản hồi/409, không chép đường dẫn thay thế hoặc lịch sử chưa xác minh. Kiểm WAV24 có dấu, nguồn/project/master và hai kích thước.
- [ ] Trên Mac, kiểm thao tác clipboard và VoiceOver của nút sao chép đoạn với đầu ra thực của thiết bị; không suy từ Web/Linux.

- [x] 0.1.132: kiểm cảnh báo Bản xuất về clip WAV đặt tại/sau cuối bài, mốc 137 BPM và trước cuối một mẫu, số/tên kênh trùng, quy tắc Mute/Solo, không nguồn/độ dài suy đoán; ẩn lúc khóa/lỗi/mất kết nối, giữ cảnh báo phần cuối và điểm cắt rỗng, 16 tên dài/compact, không chặn xuất, PCM và nguồn/Master cũ giữ nguyên sau chỉnh định tuyến/Hoàn tác.
- [ ] Trên Mac, kiểm cách đọc nhãn số/tên kênh và cảnh báo tại Bản xuất, cuộn khi nhiều tên dài; không suy từ Web/Linux.

- [x] 0.1.133: kiểm Esc hủy nháp tempo/bar có tiêu điểm, blur/Tab và IME không hủy nhầm, Esc thường sau kết thúc composition, hủy nút/Enter/Lưu/Hoàn tác cũ và ô dB riêng; giữ cùng player đang phát không tua/dừng/nạp lại, không POST, rời workspace dọn binding, strict/Web hai cỡ và signed PCM/nguồn/Master trước.
- [ ] Trên Mac, kiểm Esc, IME, focus native/VoiceOver ở ô tempo/Bars và điều khiển phát; không suy từ Web/Linux.

- [x] 0.1.134: kiểm Hoàn tác/Làm lại trước thay thế cùng revision đã đọc, giữ lịch sử khi chỉ đổi thứ tự khóa JSON/inputs/media, xóa cả hai khi nội dung khác qua Đồng bộ hoặc lượt đọc định kỳ, không thêm POST hay phục hồi bước cũ; kiểm thao tác mới/lịch sử, PCM24 có dấu và nguồn/master cũ trên Web hai kích thước.

- [x] 0.1.135: kiểm GET định kỳ cùng revision cập nhật dự án trước chỉnh đầu tiên khi lịch sử trống, đối chứng Đồng bộ, Hoàn tác trở đúng giá trị vừa đọc, giữ nháp/tiêu điểm qua GET bằng nhau, lịch sử khi media-only, revision và lịch sử mới; hai cỡ Web, PCM/source/master, đối chứng 16 kênh poll clock mô phỏng A/A và A/B.


- [x] 0.1.136: kiểm Enter theo tiêu điểm trong hai bảng xuất đoạn (ô nhịp/mẫu), đúng khoảng và chứng nhận, nháp sai/toàn bài/tổ hợp phím/IME/blur/đóng/rời màn, lặp lúc chờ và sau ACK, mất ACK rồi Đồng bộ không tự gửi lại; nút click/Tab cũ, nguồn/project/Master và signed PCM nửa mở ở hai kích thước.
- [ ] Trên Mac, kiểm hành vi phím Enter, focus của ô mốc, trình nhập ký tự và VoiceOver ở Bản xuất; không suy từ Web/Linux.


- [x] 0.1.137: tối ưu EQ riêng phía stereo có hệ số cân bằng cố định đúng 0, kiểm cả cực/gần cực, mono và stereo nội khoảng, signed zero/tiny/raw L/R/aux/Room/đỉnh, đuôi/hủy, cùng WAV/báo cáo; A/A và A/B luân phiên CPU offline có ngưỡng, giữ đối chứng nội khoảng nhiễu, actual Web hai cỡ với Undo và nguồn/master.
- [ ] Trên Mac, đo lại fixture stereo hardpan và nội khoảng, phân biệt CPU dựng offline với phát thiết bị; không suy từ phép đo Linux.


- [x] 0.1.138: kiểm cảnh báo định tuyến toàn bài khi không có kênh được phối, tất cả tắt tiếng và Solo bị tắt tiếng (có kênh không Solo vẫn bật tiếng), đối chứng có kênh hoạt động và báo cáo đỉnh mẫu bằng 0, dự án rỗng/khóa/lỗi/mất xác nhận, Dòng thời gian/Bàn mix/Bản xuất, bố cục hai cỡ, không tự ghi/chặn xuất; PCM24 có dấu, nguồn/master và Hoàn tác.


- [x] 0.1.139: kiểm dòng Nguồn của Vùng đã chọn, cặp tần số dương 44,1/96 kHz và độ dài quy đổi 48 kHz chính xác, native48/thiếu/malformed/cũ/legacy/khóa/lỗi, mốc cắt/vị trí, kênh trùng tên và Mute/Solo, nhãn trợ năng và bố cục hai cỡ, không đọc tệp/POST tự động; đối chiếu signed PCM24 và giữ nguồn/Master trước.

- [x] 0.1.140: kiểm Esc theo tiêu điểm trong ô Đổi tên kênh, giữ IME composition/Enter/Lưu, phím lặp và tổ hợp phím, blur/Tab, đổi kênh/màn, không hủy yêu cầu đang chờ xác nhận, giữ Hủy/Hoàn tác cũ. Kiểm hai kích thước Web thật với kênh trùng tên, đồng hồ trình phát và signed PCM24, nguồn/Master trước.
- [ ] Trên Mac, kiểm Esc, tiêu điểm/IME hệ điều hành và VoiceOver native trong ô tên kênh; không suy từ Web/Linux.

- [x] 0.1.141: kiểm tên tiếng Việt NFC/NFD với clipboard thật và code point gốc, kênh trùng tên/ID, no-op literal và hai chiều tương đương canonical, nháp quá 96 code point dù NFC ngắn, dấu/khoảng trắng/ký tự tương thích khác, giữ chính xác chủ/revision/tên gốc, Enter/Lưu/Hủy/Hoàn tác/Làm lại. Giữ cùng player đang phát và chứng nhận bản nghe thử/Master khi chỉ đổi dạng mã; đối chiếu signed PCM24, nguồn/Master trước và hai kích thước Web thật.
- [ ] Trên Mac, kiểm clipboard NFC/NFD, tiêu điểm/IME hệ điều hành và trình phát native; không suy từ Web/Linux.

- [x] 0.1.142: kiểm PCM Extensible 24 bit hiệu dụng căn trái trong ô 32, giữ các tần số/kênh/mask cũ, giá trị signed cực trị và ±1, qua biên khối/đổi tần số/cắt, đối chiếu WAV/báo cáo/dạng sóng với PCM24 đóng gói, kiểm 32 bit đủ hiệu dụng có byte thấp bất kỳ, float/mask/khối thiếu, tiêu đề không quét mẫu, bit đệm lỗi khi đọc và trường hợp chưa đọc/tắt/trim, hủy và không công bố tệp dở, thật hai kích thước có nhập/dựng/xuất/Hoàn tác, giữ nguồn/Master trước.
- [ ] Trên Mac, kiểm nguồn WAV Extensible 24-in-32 từ DAW và thiết bị cụ thể; không suy tương thích từ Web/Linux hoặc cách FFmpeg tự nhận định dạng.
