# Stillmix · Nhật ký

## 14/12/2026 · Khởi tạo
- Tách Stillmix thành dự án riêng để không làm gián đoạn Stillframe.
- Giao diện chọn NSH và tham khảo bố cục Sweep. Tự viết giao diện, không mang tài sản hay mã của Sweep vào dự án.
- Tách engine, dịch vụ/MCP và giao diện để kiểm độc lập rồi nối chung. Ưu tiên luồng làm việc thật từ bản mẫu đến tệp WAV thay vì điều khiển chỉ để minh họa.
- Mốc đầu kiểm tại cloud Linux: các điểm cần xác minh riêng là mở app, nghe trên macOS, latency thiết bị và đóng gói. Chưa khẳng định các mục đó đã đạt.

## 14/12/2026 · 0.1.0, thử tích hợp trên Linux
- Engine xuất Afterglow 10 giây: guitar, piano, trống và bass tổng hợp. WAV PCM stereo 48 kHz/24-bit. Đo độc lập bằng FFmpeg: −18,7 LUFS tích hợp, đỉnh thật khoảng −3,6 dBTP trên đúng bản mẫu. Không có mẫu bị cắt đỉnh sau bảo vệ. Đo này không chứng nhận bộ giới hạn true-peak cho mọi dự án.
- Bộ trộn có gain/pan, mute/solo, hai dải EQ và send vang. Có đệm dự phòng làm giảm gain toàn bản khi cần; không gọi nó là compressor hoặc limiter true-peak. Có kiểm null một stem PCM24 ở thiết lập trung tính và kiểm WAV đầu vào 16/24/32-bit.
- Luồng NSH headless thử kéo gain/pan, mute/solo, dựng bản nghe thử, gửi lệnh phát/tua/dừng cho Native AudioPlayer, xuất WAV thực và vô hiệu hóa bản cũ khi đổi thiết lập. Đã kiểm độc lập định dạng và các mẫu PCM trên file thật; chưa nghe qua thiết bị Mac.
- Kết quả tổng hợp: 23 kiểm thử engine/dịch vụ/staging, 3 luồng bridge/MCP thực, 9 bài NSH. MCP mặc định chỉ đọc, có cờ riêng cho chỉnh và xuất; kiểm hai chế độ qua stdio. Kiểm tra dự án dùng số revision và không thay file nguồn.
- Giao diện NSH đọc PRD, nhật ký và công việc từ Markdown đóng gói. Không dùng mã, hình, font đóng gói hay logo từ Sweep. Chưa phát hành GitHub hay ký/notarize.

## 14/12/2026 · 0.1.1, đổi tần số WAV
- Nhận thêm PCM WAV 44,1 và 96 kHz, đổi về 48 kHz khi dựng mà không viết lại file nguồn. Bản xuất vẫn stereo WAV 24-bit/48 kHz. Track WAV đã ở 48 kHz đi theo đường cũ; bài đối chiếu byte và báo cáo trên mẫu cũ đều khớp.
- Bài thử Linux đi qua dịch vụ nhập, dựng trước và xuất ở cả hai tần số mới; giữ đúng mốc và tần số 750 Hz trong ca thử, kênh cần im lặng vẫn im lặng. Bản nghe thử và bản xuất trùng byte.
- Đây là xử lý offline. Trong ca tổng hợp 16 track stereo dài 1,2 giây trên Linux, cùng thời lượng chuyển từ 44,1 hoặc 96 kHz mất khoảng 10 giây, so với 0,51 giây cho đầu vào 48 kHz. Không suy ra thời gian trên macOS hay mọi dự án; ưu tiên cải thiện thời gian dựng nhiều stem tiếp theo.

## 14/12/2026 · 0.1.2, tăng tốc đổi tần số tùy chọn
- Đường mặc định và đầu vào 48 kHz giữ nguyên. Nếu Python đã có NumPy tin cậy, đặt `STILLMIX_NUMPY=1` trước khi chạy để thử tăng tốc FIR cho WAV 44,1/96 kHz. Không tự cài thư viện; nếu không có hoặc kiểm tra không đạt, quay lại đường chuẩn.
- Với 16 stem stereo tổng hợp dài 1,2 giây trên Linux, lượt dựng ở tiến trình mới mất khoảng **1,94 thay vì 9,41 giây** ở 44,1 kHz và **1,57 thay vì 9,37 giây** ở 96 kHz (tính cả nạp thư viện); đỉnh bộ nhớ tăng khoảng 10–11 MiB trong ca này. Mặc định vẫn tắt. Không dùng số đó để tuyên bố tốc độ trên Mac hay chạy thời gian thực.
- Các tệp WAV và báo cáo trùng nhau ở mẫu đối chiếu, trong đó có bài dựng qua HTTP và MCP thật. So sánh các phép tính trên mọi tín hiệu chưa được bảo đảm tới từng byte vì dấu phẩy động có thể làm tròn khác. Không đổi quyền MCP và không đưa lên GitHub.
- Kiểm tra riêng dịch vụ thật qua ba lượt mỗi chế độ: mặc định, bật NumPy, và bật nhưng không có NumPy. Tổng cộng 27 WAV qua HTTP và MCP trùng từng byte, báo cáo trùng trên ca hai nguồn 44,1/96 kHz. Trung vị dựng thử đầu ở ca này 2,89 → 1,19 giây, xuất sau đó 1,98 → 0,42 giây; các số này bao gồm dịch vụ trên Linux và không suy ra thiết bị khác. Bộ kiểm thử chính 44 bài đạt; kiểm thử engine có bật tùy chọn cũng đạt.

## 14/12/2026 · 0.1.3, bắt đầu với bàn mix trống
- Mở bằng `--new-empty` cùng đường dẫn rõ ràng để tạo dự án không có các track mẫu. Không ghi đè một `project.json` đã có; mặc định vẫn mở bình thường hoặc tạo demo như trước.
- Chưa có track thì giao diện chỉ dẫn **Nguồn WAV**, không hiện sóng giả và không cho dựng/xuất. Thêm stem đầu tiên bật các nút; bỏ stem cuối trả về trạng thái trống, không xóa file nguồn.
- Bài headless Linux đi qua dự án trống → chọn stem WAV → xuất WAV thật → gỡ stem, và chạy lại luồng demo. Chưa thử trên macOS thật.

## 14/12/2026 · 0.1.4, đặt điểm vào của stem WAV
- Có thể lùi thời điểm bắt đầu của từng track WAV mà không sửa tệp nguồn. Mốc tính theo thời gian của bản phối, không phụ thuộc BPM. Đặt về 0 sẽ phục hồi cách phát cũ. Khi rút ngắn bài, phần sau điểm kết thúc không xuất ra, nhưng mốc đã đặt không bị mất.
- Sửa vị trí dùng chung kiểm tra revision ở giao diện và MCP; vẫn phải bật quyền chỉnh trên MCP. Thay đổi làm bản nghe thử cũ hết hiệu lực.
- Luồng thật trên Linux dùng hai WAV tổng hợp. Kênh 44,1 kHz lệch đúng 8.191 mẫu ở đầu ra 48 kHz; kênh 48 kHz không dịch, các tệp nguồn giữ nguyên. WAV nghe thử trùng WAV xuất. Bài đối chiếu này đạt ở cả chế độ mặc định và khi bật NumPy. Chưa thử phát trên macOS.
- NSH headless thử thêm stem vào bàn mix trống, dịch +10 ms, tải lại vẫn thấy mốc, xuất, đặt về 0 rồi gỡ track. Mẫu WAV xuất có đúng 480 khung im lặng đầu tiên ở 48 kHz. Chưa chạy qua loa hay thiết bị macOS.

## 14/12/2026 · 0.1.5, mờ đầu và cuối track WAV
- Mỗi track WAV có thể tăng hoặc giảm dần âm lượng ở biên trong tối đa một giây, mặc định tắt. Xử lý trước EQ/vang và không đổi tệp nguồn; đuôi vang có thể còn sau phần khô.
- Kiểm tra Linux bằng cách đọc mẫu PCM độc lập từ WAV xuất: tín hiệu thử có đúng điểm đầu và cuối bằng 0, phần giữa không đổi trong sai số lượng tử, bản nghe thử trùng bản xuất, đặt lại khôi phục đúng WAV ban đầu và checksum nguồn giữ nguyên. Chưa thử thiết bị phát macOS.

## 14/12/2026 · 0.1.6, xuất nhanh sau khi nghe thử
- Nếu người dùng bấm **Xuất** và dự án lẫn WAV nguồn vẫn khớp bản nghe thử của phiên đang mở, app sao chép WAV đã dựng vào một tệp riêng. Nếu kiểm tra không đạt, bộ trộn dựng lại khi hợp lệ hoặc báo xung đột. Export qua MCP vẫn dựng mới, không thay đổi quyền.
- Với bản phối tổng hợp 1,2 giây gồm hai WAV 44,1/96 kHz, 3 lượt đối chiếu qua HTTP trên Linux cho trung vị bước xuất sau khi nghe thử từ **1,34 giây xuống khoảng 0,02 giây**. WAV và báo cáo trùng khớp; đổi fade hoặc thay nguồn không dùng lại bản cũ. Đây chỉ là số đo bước xuất có sẵn bản nghe thử, gồm cả chờ kiểm tra trạng thái; chưa đo trên macOS.

## 14/12/2026 · 0.1.7, phân biệt đỉnh mẫu và true peak
- Giao diện ghi rõ đỉnh mẫu dBFS trước bảo vệ và trong WAV; bộ trộn không thêm limiter hay tự giảm true peak. Công cụ tùy chọn đo một WAV đã xuất bằng FFmpeg cục bộ, không sửa tệp hay tải âm thanh.
- Hai mẫu tổng hợp trong luồng xuất thật trên Linux: mẫu nóng có đỉnh đã lưu −1,0 dBFS nhưng đỉnh giữa mẫu +2,0 dBTP, có sẵn trong tệp nguồn; mẫu thấp hơn đo −10,0 dBFS / −7,0 dBTP. Các tệp nghe thử và xuất giống từng byte, checksum nguồn không đổi. FFmpeg làm tròn đến 0,1 dB; đây không phải chứng nhận thiết bị, phép đo macOS hoặc kết luận về méo tiếng.

## 14/12/2026 · 0.1.8, nhập nhiều track WAV
- Chọn nhiều tệp đã có trong Inputs/ rồi xác nhận một lần. Thứ tự track mới theo thứ tự chọn. Nếu một tệp không hợp lệ hoặc vượt sức chứa, không ghi dở một phần và không làm mất bản nghe thử đang đúng. Giữ nút thêm từng tệp, không thay quyền MCP.
- Luồng HTTP Linux kiểm tra một WAV lỗi, đường dẫn không hợp lệ và lựa chọn trùng/đã liên kết đều không đổi dự án. Khi nhập hai WAV hợp lệ ở 44,1/96 kHz, bản xuất stereo có đúng tín hiệu trái/phải; bản nghe thử trùng WAV xuất và checksum tệp gốc giữ nguyên. Chưa thử trên thiết bị macOS.

## 14/12/2026 · 0.1.9, cắt clip WAV
- Lưu mốc đầu và cuối nguồn cùng một lần. Mốc cuối là điểm không gồm trong clip; để trống thì giữ tới cuối tệp. Không dời vị trí clip, không xóa hay sửa nguồn.
- Bài Linux đi qua HTTP và MCP: WAV 44,1 kHz có hai dấu thử ngoài khoảng cắt; sau xuất, chỉ còn tín hiệu trong khoảng, đúng vị trí và fade. WAV nghe thử và export giống nhau; bỏ cắt khôi phục bản dựng cũ từng byte. Đã thử đường đổi tần số mặc định và tùy chọn NumPy. Chưa thử trên thiết bị macOS.

## 14/12/2026 · 0.1.10, dừng dựng WAV khi đóng Stillmix
- Khi đóng bình thường, phiên dịch vụ gửi yêu cầu dừng đến tác vụ đang dựng hoặc sao chép WAV. Chỉ dọn phần tạm của tác vụ đó; tệp nguồn và những bản xuất đã xong không bị đụng tới. Nếu bản xuất đã công bố đúng lúc đóng thì giữ lại. Không thay phạm vi quyền MCP.
- Cùng ca Linux gửi tín hiệu đóng khi đang dựng WAV tổng hợp 96 kHz dài 64 giây: bản cũ vượt quá 5 giây chờ; ba lượt bản thử dừng, dọn tạm trong 0,066–0,425 giây. Bản xuất trước và dữ liệu dự án trùng byte. Kiểm thêm dừng khi đang chờ khóa dự án. Đây là số đo dịch vụ, không phải thời gian thoát ứng dụng trên Mac.

## 14/12/2026 · 0.1.11, kiểm tra dung lượng trước khi dựng
- Dựng một lượt mới kiểm tra chỗ cho phần dựng tạm và WAV xuất; chỉ sao chép bản nghe thử hợp lệ thì không tính phần dựng tạm. Cảnh báo nêu lượng chỗ cần thêm. Kiểm tra không đặt trước dung lượng, nên thay đổi dung lượng trong lúc chạy vẫn được xử lý bằng cách không công bố tệp dở. Giới hạn bản phối chưa đổi.
- Bài chạy thật trên Linux giả lập báo hết chỗ ở tầng hệ điều hành mà không lấp đĩa: không dựng khi thiếu chỗ; bản nghe thử đúng và WAV cũ vẫn nguyên; thử lại sau khi có chỗ cho WAV trùng byte. Chưa thử trên macOS.

## 14/12/2026 · 0.1.12, tối đa 64 ô nhịp
- Nhập số ô nhịp trực tiếp hoặc dùng nút tăng/giảm. Vẫn tối đa 16 kênh. Dự án 64 ô nhịp ở 120 BPM dài 2 phút 8 giây, còn ở 60 BPM dài 4 phút 16 giây. Có thể đặt kênh WAV sau mốc 64 giây cũ; giới hạn nhập mốc cắt nguồn vẫn 180 giây. Cách kiểm dung lượng và dừng khi đóng không đổi.
- Kiểm thực tế trên Linux qua HTTP và WAV 48 kHz/24-bit: 64 ô nhịp ở 60 BPM cho đúng 12.288.000 khung âm thanh, dấu thử vào đúng cuối, đọc đúng các byte cuối ở bản nghe và bản xuất. Đây là bài thưa với một stem ngắn ở cuối, không phải thời gian dựng bài nhiều kênh.
- Đo riêng bốn nhạc cụ tổng hợp chạy suốt 128 giây khoảng 31 giây trên Linux; ca một stem đổi tần số 44,1 kHz dài 64 giây mất khoảng 48 giây mặc định hoặc 10 giây với NumPy đã cài. Các số đo không áp dụng cho mọi bản phối, không phải phát trực tiếp và chưa đo trên macOS.
 
## 14/12/2026 · 0.1.13, hoàn tác và làm lại chỉnh mix
- Hai nút giữ tối đa 20 lần chỉnh mix đã được dịch vụ xác nhận trong phiên đang mở. Không lưu lịch sử vào dự án, không hoàn tác thêm/gỡ track và không thay engine, quyền MCP hay tệp WAV nguồn. Chỉnh mới sau khi hoàn tác xóa nhánh làm lại.
- Thay đổi từ nơi khác hoặc đổi cấu trúc làm mới lịch sử. Hoàn tác gửi cùng kiểm tra revision với các chỉnh sửa thường. Bản nghe thử cũ không được dùng nếu mix đã đổi.
- Kiểm NSH headless với dự án demo và dự án WAV trống; thử thao tác không hợp lệ, vị trí xa và cặp mốc cắt. Qua cầu nối thật, chỉnh gain/pan làm WAV đổi; đảo thay đổi cho WAV trùng từng byte bản gốc, làm lại trùng bản đã chỉnh. Sau ghi từ MCP, lệnh đảo dùng revision cũ bị từ chối. Chưa thử trên thiết bị macOS.

## 14/12/2026 · 0.1.14, phóng dạng sóng từ bản nghe thử
- Giữ tổng quan 96 cột. Chọn vùng 0,25 hoặc 0,5 giây để xem hai kênh trái/phải và đỉnh mẫu riêng, chuyển vùng trước/sau hoặc tua trực tiếp trong vùng. Chỉ đọc bản nghe thử hiện hành, không đọc tệp stem. Đổi bản phối hoặc lỗi đọc thì trở về tổng quan.
- Một lượt đọc tối đa 144.000 byte PCM; các lần bấm liên tiếp chỉ giữ lựa chọn mới nhất. Bộ đọc kiểm định dạng 48 kHz/24-bit stereo, biên byte và revision; tính đỉnh theo khối và không giữ PCM sau đó. Không đổi engine, MCP hay tệp WAV xuất.
- Kiểm headless với cầu nối thật trên Linux: mẫu mono pan hết sang trái/phải chỉ hiện tín hiệu đúng bên; kiểm vùng im lặng, mép bản xuất, tua và kết quả đến muộn. Chưa thử phát hay hiệu năng UI trên macOS.

## 14/12/2026 · 0.1.15, Nén nhẹ trên Master
- Nút Nén nhẹ mặc định tắt, dùng một preset cố định: ngưỡng −14 dBFS, tỉ lệ 2:1, gối 6 dB, attack 12 ms và release 100 ms. Hai kênh cùng mức giảm, không thêm độ trễ hay tự bù âm lượng. Phân biệt mức nén cao nhất với mức giảm đều để bảo vệ đỉnh đã có. Nén nhẹ không phải limiter true-peak.
- WAV demo tổng hợp trên Linux: tắt nén cho WAV và báo cáo trùng từng byte với dự án không khai báo tính năng. Bật nén giữ đúng 480.000 khung, giảm tối đa khoảng 4,03 dB; bước kiểm tra đỉnh báo không có mẫu bị cắt. Tốc độ và âm thanh thực tế trên macOS chưa kiểm tra qua thiết bị.
- Giao diện, dịch vụ local và MCP dùng cùng kiểm tra sửa đổi dự án, không thêm quyền. Bản nghe thử cũ bị thu hồi khi bật hoặc tắt. Hoàn tác/ làm lại hoạt động như các chỉnh mix khác; nguồn WAV không thay đổi.

## 14/12/2026 · 0.1.16, đo LUFS và true peak của WAV xuất
- Trong Bản xuất, người dùng bấm đo khi có FFmpeg cục bộ và WAV vừa xuất còn đúng phiên. Không tự quét, không cài phần mềm, không thêm công cụ MCP và không sửa WAV. Khi không có phép đo đáng tin, mục tương ứng hiện Chưa xác minh.
- Tách phép đo LUFS của nội dung nguyên gốc khỏi phép đo true peak có thêm mẫu im lặng ở hai đầu để tính cả xung sát mép. Đỉnh mẫu dBFS vẫn là số đo riêng. Kết quả là ước tính trên tệp, không chứng nhận tiêu chuẩn.
- Kiểm WAV tổng hợp qua cầu nối thật trên Linux: đỉnh mẫu −1,0 dBFS và true peak +2,1 dBTP, khớp phép đo độc lập trên cùng tệp. Dữ liệu nguồn, WAV đã xuất và bản nghe thử trùng từng byte trước/sau phép đo. Chưa thử trên macOS.

## 14/12/2026 · 0.1.17, cảnh báo đuôi clip nằm ngoài bản phối
- Dựng thử hoặc xuất có thể báo thời lượng cuối clip WAV đang hoạt động nằm ngoài bản phối. Có thể thêm ô nhịp hoặc đưa clip vào sớm hơn. Không chặn xuất, không thay đổi tệp và không khẳng định phần nằm ngoài có tiếng.
- Dùng báo cáo lần dựng hiện hành trên đồng hồ 48 kHz. Không tính phần đã chủ ý cắt, không dùng báo cáo cũ sau chỉnh sửa. Phần dưới 1 ms vẫn được ghi rõ. Không đọc audio thêm chỉ để tìm cảnh báo.
- Kiểm trên Linux với WAV 44,1 và 96 kHz, phần vượt 4.300 khung mẫu hoặc một khung. WAV xuất vẫn trùng từng byte với bản nghe thử; tệp nguồn không đổi. Chưa thử macOS.

## 14/12/2026 · 0.1.18, ước tính đuôi clip trước khi dựng
- Trước khi dựng, app có thể cho biết phần đuôi clip WAV đang hoạt động sẽ nằm ngoài bản phối. Chỉ đọc header cần thiết của tệp đã thêm, giữ thông tin trong phiên và không quét mẫu âm thanh. Sau dựng chuyển sang số đo thực; nếu chưa xác minh được metadata thì không đoán. Không thêm quyền MCP hay cản trở xuất.
- Kiểm cả đổi tệp cùng kích cỡ mà dự án không đổi và phần vượt đúng một mẫu sau đổi tần số. Đã thử luồng giao diện thật trên Linux: cảnh báo 99,98 ms trước dựng, số thực khớp sau dựng; đưa clip về đầu thì cảnh báo biến mất. WAV và engine phối âm không thay đổi. Chưa thử macOS.

## 14/12/2026 · 0.1.19, bố cục dựng đa track
- Màn mở mặc định là Dòng thời gian. Các track dùng chung thước ô nhịp và thời gian; có mute/solo, chọn kênh, tua khi bản nghe thử sẵn và bảng chỉnh có thể gập. Bàn mix, Nguồn WAV, Bản xuất và tài liệu vẫn vào được. Đổi trang không đổi dự án hay âm thanh.
- Hàng Synth hiển thị các mốc bắt đầu nốt thật, không giả dạng sóng. WAV có độ dài theo báo cáo dùng đồng hồ 48 kHz sau đổi tần số và cắt; chưa biết độ dài thì chỉ hiện mốc vào. Cảnh báo trước khi dựng từ 0.1.18 vẫn giữ.
- Giao diện ưu tiên xem, chọn và định vị; chưa có kéo clip hoặc cắt bằng tay nắm trên timeline, chưa có dạng sóng PCM riêng từng clip. Vẫn chỉnh vị trí, cắt và fade bằng bảng chỉnh. Qua kiểm thử NSH trên Linux với demo tổng hợp và WAV mẫu, chưa thử qua AppKit hay macOS thật.

## 14/12/2026 · 0.1.20, kéo clip WAV trên dòng thời gian
- Kéo ngang thân clip WAV hoặc mốc vào khi chưa có thông tin độ dài. Khi giữ chuột chỉ hiện vị trí dự kiến; thả hợp lệ mới lưu một lần nên một lần Hoàn tác đưa clip về mốc cũ. Thao tác hủy hoặc không đổi vị trí không ghi. Không sửa WAV, phần cắt hay fade, không kéo synth/sang kênh khác.
- Bám phách mặc định tắt. Khi bật, tính mốc theo BPM/số ô và đồng hồ 48 kHz, không cộng dồn sai số. Hủy kéo nếu dự án, chiều rộng, bảng chỉnh hoặc khóa phiên đổi giữa thao tác.
- Luồng Linux qua NSH và dịch vụ thật: kéo WAV đã cắt còn 100 ms tới 0,625 giây bằng đúng một lần sửa; Hoàn tác trở về 0, làm lại về đúng 0,625 giây và lần dựng vẫn giữ 100 ms. Chưa thử macOS.

## 14/12/2026 · 0.1.21, cắt đầu và cuối clip WAV trên timeline
- Khi đã dựng/xuất và có độ dài clip xác minh, chọn clip có đủ chỗ để hiện tay nắm mép. Mép phải chỉ xuất hiện ở cuối clip thật, không lấy mép giới hạn của bài làm mép cắt. Giữ tối thiểu một mẫu; giữ nút cắt trong bảng chỉnh cho clip quá ngắn hoặc chưa có độ dài.
- Kéo mép trái cập nhật vị trí và mốc cắt cùng một lần để phần giữ lại không bị dời; kéo mép phải không đổi điểm vào. Cả hai có thể bám phách, một lần thả hợp lệ tương ứng một lần hoàn tác. Không đổi WAV gốc. Kiểm trạng thái trước khi lưu; nếu thông tin đã đổi hoặc thao tác bị hủy thì không ghi.
- Luồng HTTP thật trên Linux: với WAV 44,1/96 kHz, xung giữa vẫn ở đúng mẫu trên timeline sau cắt hai mép, và phục hồi cài đặt cũ cho WAV khớp từng byte. NSH thử kéo tay nắm cùng Hoàn tác/Làm lại. Chưa thử trên macOS.

## 14/12/2026 · 0.1.22, dạng sóng nguồn một clip
- Trên timeline, chọn WAV đang hoạt động và bấm Đọc dạng sóng nguồn. Dùng đỉnh biên độ lớn nhất giữa các kênh PCM gốc, không trộn hai kênh để tránh mất xung lệch pha, trước đổi tần số, gain, fade và hiệu ứng. Tối đa 96 cột cho phần clip có mẫu, dài không quá 16 giây. Không dựng âm thanh chỉ để vẽ và không cho kéo mép từ vùng chỉ đọc.
- Tách việc đọc khỏi nghe thử/xuất và không thực hiện trong lần tải trạng thái. Thay tệp cùng tên mất số đo cũ; thay vị trí hoặc gain có thể giữ số đo nếu cùng nguồn và đúng phần mẫu. Giao diện chỉ vẽ clip đang chọn và bỏ dữ liệu cũ khi chỉnh mép. Không thay engine, báo cáo dựng, file WAV hoặc quyền MCP.
- Kiểm qua HTTP thật ở 44,1 và 96 kHz: xung ngay ngoài mép cắt không xuất hiện, xung lệch pha còn nguyên; bản nghe thử và nguồn giữ từng byte. Kiểm kết quả đến muộn khi thay tệp cùng revision và khi đã chọn clip khác. Chưa thử trên macOS.

## 14/12/2026 · 0.1.23, phóng dòng thời gian
- Phóng quanh clip WAV đã chọn bằng Vừa clip, về lại bằng Cả bài; có nút thu/phóng, dịch nửa khung và nhấn tổng quan để tới mốc. Dùng cùng đồng hồ mẫu cho thước, đầu phát, hình clip và cắt. Chỉ mép thật mới hiện tay nắm; đổi vùng xem giữa lượt kéo hủy thao tác. Không cần dựng lại hay lưu dự án để phóng.
- Đã thử NSH Linux với WAV 200 ms trong bản phối 64 ô nhịp ở 96 BPM. Ở cửa sổ 1024 × 660, độ rộng clip từ 0,69 lên khoảng 178 điểm khi phóng quanh clip. Bài thật qua dịch vụ kiểm tua tới khoảng 42,144 giây, cắt một lần và hoàn tác được. Số đo là độ rộng hiển thị headless, không phải độ trễ phát trên Mac. Chưa thử macOS.

## 14/12/2026 · 0.1.24, đọc dạng sóng cho clip dài hơn
- Dạng sóng nguồn hỗ trợ phần clip đang đặt dài đến 40 giây. Đọc đỉnh theo mẫu PCM 16/24/32-bit đã lưu rồi chuẩn hóa một giá trị mỗi khối; không bỏ mẫu và không đổi bộ trộn, xuất, quyền MCP hay timeout 5 giây. Vẫn đọc theo yêu cầu cho một clip, không quét khi cập nhật trạng thái. Nếu có lượt dựng hoặc xuất mới, dừng lượt đọc dạng sóng.
- Đo qua HTTP thật trên Linux với stereo 96 kHz/24-bit tổng hợp dài 40 giây: 5 lượt, trung vị 1,12 giây và chậm nhất 1,55 giây trong ca này. Chọn 40 giây thay vì 60 với khoảng đệm cho mức tải thay đổi. Không suy ra tốc độ nghe, phát thời gian thực hoặc máy macOS.

## 14/12/2026 · 0.1.25, thấy vùng fade đã áp dụng trên timeline
- Khi bản dựng xác nhận clip WAV đang chọn, timeline hiện đường Fade clip trước EQ/vang. Giữ nguyên dạng sóng PCM nguồn; không thêm tay nắm vào thân/mép clip, không đổi tệp và không đổi DSP. Nếu nguồn, bản dựng hoặc chỉnh sửa thay đổi thì không vẽ từ thông tin cũ.
- Tính độ dài trên phần clip còn được giữ sau cắt hoặc sau giới hạn cuối bài. Fade một mẫu giảm mẫu đó về 0; hai fade chồng thì nhân hai mức chứ không ghép chéo. Với 110 cấu hình tổng hợp trên Linux, công thức hiển thị đối chiếu khớp hơn 5 triệu mẫu-kênh của engine. Đường vẽ gọn hơn số mẫu nhưng không dời vùng fade theo mép khung nhìn.
- Kiểm luồng NSH và dịch vụ thật: cấu hình hai fade 1 giây, cắt clip chỉ còn 120,625 ms; sau dựng hai giá trị được hiển thị đúng độ dài thực. Chưa thử trên macOS.

## 14/12/2026 · 0.1.26, xuất một đoạn của bản phối
- Dựng thử, phóng tới vùng cần lấy rồi bấm Xuất đoạn · Mọi kênh. Hai mốc tính theo mẫu 48 kHz: có mẫu đầu nhưng không gồm mốc cuối. Sao chép đúng PCM stereo WAV 24-bit từ bản nghe thử đúng phiên vào tệp mới, không dựng lại và không ghi đè. Bản xuất đầy đủ, báo cáo và số đo LUFS/true peak của nó giữ nguyên.
- Lượt xuất đọc xác minh toàn bản nghe thử và kiểm tệp đoạn trước khi công bố. Đổi tệp WAV hay tạo lại preview ở cùng revision cũng không dùng lại yêu cầu cũ. Nếu trạng thái thay đổi sau khi tệp đã được đặt vào Exports, app yêu cầu kiểm tra thư mục trước khi thử lại; không tự xóa tệp có thể đã được lưu. Không thêm quyền MCP.
- Đã kiểm HTTP qua dịch vụ thật và NSH Linux: đoạn từ 2,5 đến trước 7,5 giây có đúng 240.000 khung và PCM trùng với bản nghe thử. Có ca 1 khung, nhiều khối, thiếu chỗ, trùng tên, thay nguồn và hủy. Chưa thử macOS.

## 14/12/2026 · 0.1.27, đối chiếu dạng sóng giữa các kênh
- Sau Dựng thử, chọn từng WAV và bấm Đọc dạng sóng nguồn. Khi đổi kênh, dòng thời gian giữ tối đa bốn hàng đã đọc gần nhất, mỗi hàng tối đa 96 đỉnh. Không tự mở tệp khi chọn, cuộn hoặc tua. Trước khi dựng, chỉ hiện hàng nguồn của clip đang chọn. Với clip đủ rộng nhưng chưa có số đo, hiện nhãn trung tính, không vẽ biên độ giả.
- Chỉ giữ các đỉnh trong bộ nhớ của phiên, không giữ PCM. Khi dịch vụ báo bản nghe thử không còn khớp hoặc tệp nguồn đã thay đổi, bỏ các hàng cũ. Không phát hiện thay tệp tức thì giữa hai lần đồng bộ. Giữ nguyên bộ trộn, quyền và API.
- Trên Linux, kiểm qua NSH ở 1024 × 660 và 1440 × 960, cuộn dự án 16 kênh và đọc thêm hàng thứ năm. Trong 12 lượt tua sau khi làm nóng, cả khi chưa đọc lẫn khi có bốn sóng đều ghi nhận 57 thao tác, 12 lần cập nhật và không phải bố trí lại giao diện. Đây là bộ đếm của NSH headless, không phải thời gian dựng, tốc độ khung hình hay độ trễ trên Mac.
- Kiểm với dịch vụ thật và bốn WAV tổng hợp dài 5 giây: bản nghe thử trước khi đọc và bản xuất sau khi đọc trùng từng byte. Thay tệp đầu tiên bằng tệp khác cùng tên, kích thước và thời gian sửa không đổi số phiên bản dự án; sau khi đồng bộ, không còn sóng cũ. Chưa thử trên macOS.

## 14/12/2026 · 0.1.28, tua về đầu vùng đang xem
- Sau Dựng thử, phóng một đoạn trên Dòng thời gian. **Tua đầu vùng** theo mốc trái kể cả khi dịch vùng. Nút gửi một lần kiểm tra trạng thái, sau đó yêu cầu trình phát tua đến số mẫu đầu chia 48.000, không lấy thời gian làm tròn trên nhãn. Khi chuyển màn hình, đổi vùng, dừng phát hoặc bản nghe thử đã khác trong lúc chờ, bỏ yêu cầu cũ. Không thêm phím tắt toàn cục. Tùy chọn **Lặp cả bài** không phải lặp vùng.
- NSH trên Linux: kiểm khi chưa có bản nghe thử, toàn bài, đang phát, tạm dừng, đổi vùng, dữ liệu cũ, gõ số ô nhịp và Tab. Ở mẫu 151.881, lệnh tua là 151881/48000 giây dù nhãn ghi 00:03,164. Kiểm bố cục tại 1024 × 660 và 1440 × 960. Với dịch vụ thật và bản tổng hợp 10 giây, ba lần tua đến 2,5 → 5 → 2,5 giây chỉ dùng GET. Khi chủ động xuất đoạn [120000, 360000), cả 1.440.000 byte PCM khớp bản nghe thử, không đổi dự án.
- Đây là kiểm lệnh, không phải phép đo đầu ra loa. [Mã Apple của NSH 0.9.0](https://github.com/longbridge/nsh/blob/24aaed6cad66d4456cbaae5145694dd9c1aafae0/crates/nsh-platform-apple/src/audio.rs#L669-L676) dùng thang 600 đơn vị/giây khi tua và [lặp từ đầu khi hết tệp](https://github.com/longbridge/nsh/blob/24aaed6cad66d4456cbaae5145694dd9c1aafae0/crates/nsh-platform-apple/src/audio.rs#L875-L895). [Cập nhật tiến độ](https://github.com/longbridge/nsh/blob/24aaed6cad66d4456cbaae5145694dd9c1aafae0/crates/nsh-core/src/audio.rs#L51) mỗi 250 ms không đủ để lặp A/B chính xác. Cần đo trên Mac, không dùng bộ hẹn giờ JavaScript để giả lập lặp liền mạch.

## 14/12/2026 · 0.1.29, chọn kênh kế cận bằng bàn phím
- Trên NSH Web/Linux 1024 × 660, khi viền bàn phím ở tên Piano, bản 0.1.28 không chuyển sang Drums khi nhấn ↓. Người dùng phải dùng Tab qua các điều khiển trong hàng. Nay ↑/↓ trên tên kênh hoặc thân clip chuyển đến đúng phần tương ứng ở hàng kế cận, cuộn dọc vừa đủ để hiện hàng đó. Không đăng ký phím tắt toàn ứng dụng.
- Kiểm với giao diện Web nối dịch vụ thật: 4 kênh synth và 12 WAV tổng hợp, đang phóng 2×. Đi từ tên kênh 2 xuống kênh 16 rồi từ vùng clip lên kênh 1. Các hàng đến hiện đủ, vùng thời gian vẫn 0–5 giây. Không có POST trong lúc di chuyển; tệp dự án giữ nguyên từng byte.
- Kiểm NSH headless: đổi thứ tự và gỡ kênh đang chọn qua đồng bộ, giữ bản nháp cắt của từng clip, nhập số ô nhịp và chỉnh âm lượng ±0,5 dB bằng mũi tên. Không sửa âm thanh hay giao thức. Chưa thử trên macOS hoặc với VoiceOver.

## 14/12/2026 · 0.1.30, dựng WAV 24-bit nhanh hơn và giữ ít bộ nhớ hơn
- Đường mặc định không thêm thư viện: căn từng mẫu PCM 24-bit vào số nguyên có dấu 32-bit trước khi chuẩn hóa. Khối stereo gốc chỉ sống tới lúc tách trái/phải, không giữ trong mỗi trình đọc đang chờ. Cách đổi tần số và bộ trộn không đổi.
- Ba cặp xen kẽ trên Linux, 16 WAV stereo PCM24/48 kHz tổng hợp dài 32 giây: trung vị thời gian dựng 51,30 → 32,72 giây, CPU 51,05 → 32,59 giây, RAM đỉnh tiến trình 29,34 → 20,38 MiB. WAV và JSON báo cáo trùng từng byte. CPU cloud dao động; không dùng số này để hứa tốc độ trên Mac hoặc mọi định dạng. PCM16/32 giảm RAM trong mẫu thử nhưng thời gian dựng không cùng xu hướng; chưa thấy giảm RAM khi đổi tần số ở mẫu 44,1 kHz.
- Đã đối chiếu toàn bộ 16.777.216 giá trị PCM24, biên cuối khối, âm cực trị, 16/24/32-bit mono/stereo tại 44,1/48/96 kHz, dừng dựng và đọc ngắn. Kiểm tệp nguồn không đổi. Tiếp theo: đo trên Mac và các dự án thực có nhiều kênh khác tần số; chưa kiểm thiết bị phát native.

## 14/12/2026 · 0.1.31, xuất đoạn rõ trạng thái và dựng nhanh khối im lặng
- Xuất đoạn hướng dẫn Dựng thử khi đã xác nhận bản nghe thử hết hiệu lực. Khi chưa biết yêu cầu có tạo tệp hay không, giữ cảnh báo kiểm tra Exports/ trước khi thử lại. Không gửi lại POST, không ghi đè WAV, không thay quyền MCP hay giao thức.
- Khi khối đầu ra sau bộ trộn và hiệu ứng toàn giá trị 0, ghi đúng số byte zero thay vì đóng gói từng mẫu. Không bỏ qua xử lý hiệu ứng, bộ sinh nhiễu dither, kiểm dung lượng hoặc điểm hủy. Chỉ một mẫu khác 0 vẫn qua bước đóng gói cũ.
- HTTP Linux ca 256 giây chỉ có 0,1 giây âm thanh cuối: ba lượt thử nháp 13,28–18,50 giây, WAV 12.288.000 khung và JSON trùng bản gốc. Ba lượt đối chứng cùng đợt chạm giới hạn 35 giây, không phải thời gian dựng hoàn tất; tải cloud thay đổi, bản gốc từng qua ở đợt khác. Không thấy bản phối 16 kênh dày tín hiệu chậm đi ổn định; không khẳng định nhanh hơn. Kiểm signed zero, tín hiệu rất nhỏ, vang đuôi, clipping, mép khối, spool ngắn, hủy và ENOSPC. Chưa đo trên Mac.
- NSH Web/Linux với cầu thật: WAV nguồn đổi nhưng tên, kích thước và mtime giữ nguyên; POST trả 409, app đồng bộ đúng một lần, hướng dẫn dựng mới. Sau khi tự bấm dựng và xuất, vùng [48001,72001) đúng 24.000 khung so với phép tính độc lập. Không có tệp cũ được tạo.

## 14/12/2026 · 0.1.32, giữ vùng đang xem khi đổi giữa Dòng thời gian và Bàn mix
- Trên bản 0.1.31, phóng 2× vùng 2,5–7,5 giây, sang Bàn mix chọn Drums rồi quay lại: kênh đúng nhưng thước về 1×. Nay giữ mốc theo mẫu trong phiên, không giữ giao diện chạy ngầm, không ghi vào dự án và không dùng mốc đó làm bằng chứng bản nghe thử còn hợp lệ.
- NSH Web/Linux 1024 × 660 với dịch vụ thật: cùng thao tác vẫn hiển thị Drums và khung 2×, không POST, tệp dự án nguyên byte. Ở phiên khác, bấm Dựng thử đúng một lần rồi phát: chuyển màn hình khi đang phát hoặc tạm dừng không tạo thêm POST, không đổi hai mốc. NSH headless kiểm cả khi đang phát và tạm dừng, giữ vùng [151881, 181881) chính xác, không phát lại hay tua tự động.
- Thay 4 ô ở 96 BPM bằng 5 ô ở 120 BPM vẫn dài 10 giây nhưng đổi lưới nhịp nên trả về toàn bài. Đổi âm lượng không đổi vùng, nhưng bản nghe thử cũ không còn cho phép tua hoặc xuất đoạn. Chưa đo trên macOS.

## 14/12/2026 · 0.1.33, xuất theo ô nhịp
- Tham khảo cách [Logic Pro đặt điểm đầu và cuối](https://support.apple.com/guide/logicpro/set-the-bounce-range-lgcp190ba9b7/mac), [Ableton Live chọn vùng xuất](https://www.ableton.com/en/manual/managing-files-and-sets/) và [REAPER đặt phạm vi kết xuất](https://dlz.reaper.fm/userguide/R600up005.pdf#page=15). Trước đây chỉ lấy được đoạn theo khung đang phóng. Nay chọn ô đầu và ô cuối bao gồm cả ô cuối, độc lập với khung nhìn. Cả hai thao tác dùng cùng lệnh xuất đoạn, không đổi xử lý âm thanh.
- Tính từng mốc tuyệt đối, không nhân độ dài một ô đã làm tròn. Ví dụ ô 64 ở 137 BPM lấy mẫu [5297518, 5381606). NSH headless chặn ô trống, số không nguyên, mốc đảo, ngoài bản phối và toàn bài. Khi đổi từ 4 ô 96 BPM sang 5 ô 120 BPM, dù vẫn dài 10 giây, không dùng lại mốc cũ. Chưa có bản nghe thử phù hợp thì cần dựng thử. Đóng khung nhập hoặc dựng, đo lại có thể xóa lựa chọn chưa xuất.
- NSH Web/Linux, 1024 × 660 và 1440 × 960: Afterglow tổng hợp, 4 ô ở 96 BPM, thước 1×. Dựng thử, kiểm mốc 2–4, đóng khung, xuất master và đo, mở khung nhập lại 2–4 rồi bấm xuất đoạn đúng một lần. Tệp WAV stereo 24-bit 48 kHz chứa 360.000 mẫu mỗi kênh, dài 7,5 giây. Toàn bộ 2.160.000 byte PCM trùng khớp đoạn [120000, 480000) của bản nghe thử và master. Dự án giữ nguyên; số đo master không đổi (−18,7 LUFS, −3,6 dBTP). Chưa kiểm trên macOS.

## 14/12/2026 · 0.1.34, giữ kênh đang chọn trong tầm nhìn
- Khi mở Dòng thời gian hoặc Bàn mix, cuộn vừa đủ để thấy hàng của kênh đang chọn. Chỉ cuộn một lần mỗi lượt vào; không đổi focus hoặc kéo lại khi người dùng cuộn tay. Giữ vị trí phát, mức phóng ngang và Master.
- Đã kiểm trên NSH Web/Linux 1024 × 660, 12 kênh: kênh 12 hiện trong Bàn mix, kênh 11 hiện khi trở về timeline. Bốn lượt đọc, không có lệnh ghi hoặc tua, dữ liệu dự án nguyên từng byte. Hồi quy thêm hàng đầu, cuộn tay, đồng bộ và khi kênh không còn.
- Không đổi âm thanh, đường xuất hoặc giới hạn tài nguyên. Chưa thử thao tác này trên giao diện macOS native.

## 14/12/2026 · 0.1.35, thấy clip khi phóng tới
- Vừa clip và Mốc WAV đưa hàng của kênh đã chọn vào tầm nhìn, kể cả khi bấm lại ở đúng mức phóng. Không đổi focus, vị trí phát hoặc cách cuộn tay.
- NSH Web/Linux 1024 × 660, 64 ô, 12 WAV: một clip 250 ms ở giây 251,75 hiện đúng ở 256× kể cả sau khi cuộn tay lên rồi bấm lại; hiển thị đúng 96 cột sóng đã đọc. Mốc WAV cũng hiện đúng hàng ở 8×. Không dựng, xuất, ghi dự án hay đọc lại dạng sóng ngoài lần đọc người dùng yêu cầu.
- Chưa kiểm trên macOS; kiểm thêm bàn phím, VoiceOver và khi mở dự án nhiều kênh trên thiết bị thật.

## 15/12/2026 · 0.1.36, gỡ liên kết WAV không hiện trong danh sách
- **Nguồn WAV** vẫn liệt kê kênh đang liên kết nếu tên nguồn không xuất hiện trong danh sách. Nhắc khôi phục tên cũ và làm mới nếu muốn giữ thiết lập; có nút **Gỡ kênh** riêng. Không coi việc vắng trong danh sách là tệp đã mất, không xóa WAV và không gỡ tự động.
- Kiểm trên NSH Web/Linux 1024 × 660 và dịch vụ thật: sau đổi tên WAV trống, gỡ đúng kênh cũ một lần, ba tệp nguồn và đoạn xuất 4.800 khung mẫu giữ nguyên. Kiểm thêm đủ 16 kênh, hai liên kết cũ trỏ cùng tệp, nguồn quay lại danh sách và trường hợp phiên bản dự án đã đổi.
- Không thêm API hoặc đổi cách dựng và xuất; chưa kiểm trên macOS.

## 15/12/2026 · 0.1.37, cảnh báo clip bị cắt hết vì nguồn ngắn
- Khi điểm đầu cắt chạm hoặc vượt cuối tệp WAV đã xác minh, Stillmix chỉ cách chỉnh hoặc bỏ cắt. Chỉ hiện cho kênh tham gia phối trong phạm vi bản nhạc, không đoán từ mức đỉnh hoặc độ im lặng. Không sửa dự án, chặn xuất hay tự dựng.
- Kiểm qua NSH Web/Linux và dịch vụ thật: Guitar có điểm cắt ở 0,25 giây. Sau khi thay WAV cùng tên từ vừa đúng 12.000 mẫu quy đổi lên 12.001 mẫu, cảnh báo biến mất ở lượt kiểm kế. Không thêm thao tác đọc PCM; báo cáo và tệp xem trước/xuất vẫn trùng bản đối chiếu.
- Đã kiểm thêm WAV 44,1/48/96 kHz, mute, solo, tệp thay cùng tên và dữ liệu không đủ để kết luận. Chưa thử trên macOS hoặc nghe trên phần cứng thật.

## 15/12/2026 · 0.1.38, chỉ đúng kênh cần sửa clip
- Cảnh báo clip rỗng thêm số kênh. Nếu đang mở kênh khác, nhắc chọn kênh đúng trên Dòng thời gian; chỉ gợi ý **Bỏ cắt** khi cảnh báo thuộc đúng kênh đang chọn. Nhiều cảnh báo thì chỉ dẫn chọn từng kênh. Không chọn kênh hay sửa clip thay người dùng.
- NSH Web/Linux 1024 × 660 kiểm tên trùng, tên dài, 16 kênh và cả hai hướng dẫn. Vùng timeline không đổi chỗ, không ghi dự án, không tua hoặc dựng. Chưa thử VoiceOver và macOS native.

## 15/12/2026 · 0.1.39, nghe thử sau khi đã xuất master
- **Dựng thử** lần đầu trong phiên có thể sao chép master vừa xuất sang một WAV riêng sau khi xác minh dự án, nguồn, báo cáo và dữ liệu WAV. Không đổi đường **Dựng lại**, quyền MCP hay cách xuất đoạn. Nếu không chứng minh được hai bản khớp thì dùng đường dựng thường hoặc báo xung đột; không công bố tệp dở.
- Ba cặp đo xen kẽ qua HTTP trên Linux: 8 WAV tổng hợp, bản phối 1,2 giây, trung vị 0,673 → 0,035 giây; 12 WAV, 4,8 giây, 3,883 → 0,047 giây. WAV, báo cáo chuẩn hóa và 1.586 khung của đoạn trích trùng byte. Chỉ đo lượt dựng đầu sau khi đã xuất, không phải tăng tốc bộ trộn hoặc số đo từ macOS.
- Kiểm bản nguồn hoặc master đổi lúc sao chép, báo cáo không hợp lệ, đổi dự án, tên trùng và hủy. Tiếp theo: thử phát qua thiết bị macOS và đo với master dài; không suy từ các ca tổng hợp ngắn.

## 15/12/2026 · 0.1.40, giữ tên kênh đang chỉnh
- Ghim số và tên kênh phía trên vùng cuộn của bảng **Chỉnh kênh** trên Dòng thời gian và Bàn mix. Không thêm nút, không đổi tiêu điểm, không cuộn thay người dùng. Số kênh theo thứ tự hiện tại; khi hai kênh trùng tên vẫn phân biệt được.
- Kiểm NSH Web/Linux 1024 × 660 với 16 WAV tổng hợp: Air số 15 và Jazz số 16 vẫn nhận diện được dù cuộn hai vùng, nút Bỏ cắt vẫn hiện đủ và Master giữ nguyên. Tab vẫn tới các điều khiển; chỉ đọc trạng thái, dự án và WAV không thay đổi. Kiểm thêm tên dài, đổi thứ tự, gỡ kênh và dự án trống.
- Không đổi engine, quyền MCP hay cách dựng/xuất. Tiếp theo: kiểm cuộn, tiêu điểm và đọc tên đầy đủ với VoiceOver trên macOS thật.

## 15/12/2026 · 0.1.41, nhãn clip WAV ngắn dễ đọc
- Không ép ngang hai mốc thời gian để nhét vào clip hẹp. Nếu không đủ chỗ, hiện thời lượng clip trong bản phối thay vì thời lượng phần đang thấy; nếu vẫn không vừa thì ẩn dòng giờ. Giữ chi tiết ở **Vùng đã chọn** và cung cấp biên mẫu chính xác trong nhãn trợ năng khi có báo cáo bản dựng hợp lệ.
- NSH Web/Linux 1024 × 660: clip Piano 200 ms ở mức 1× hiện “200 ms” thay cho hai mốc bị ép còn khoảng nửa chiều ngang; ở 2× hiện đủ đầu và cuối. Kiểm mốc [30039,39639), vùng chỉ thấy một phần clip, hai tay nắm và chọn kênh bằng mũi tên. Không đổi mốc, thao tác kéo/cắt hay ghi dự án.
- Ca 16 kênh kiểm đổi mức phóng và cuộn: 320 lượt chọn dạng nhãn, 32 phép đo chữ nhờ giữ tối đa một cặp đo trên mỗi hàng. Đây là số thao tác trên dữ liệu thử, không phải số đo FPS trên Mac. Tiếp theo: kiểm font, scaling và VoiceOver khi có macOS.

## 15/12/2026 · 0.1.42, đóng gói WAV 24-bit dùng ít CPU hơn
- Chỉ đổi cách ghi các số nguyên PCM24 đã qua làm tròn, dither và giới hạn giá trị: đóng gói theo nhóm tối đa 2.048 mẫu, bỏ byte dấu thừa. Không đổi công thức phối, cách đo đỉnh, tính dung lượng hay điểm kiểm hủy.
- Đối chiếu đủ 16.777.216 mã PCM24 dưới dạng little-endian với phép chuyển từng số có dấu; toàn bộ 50.331.648 byte khớp. WAV và báo cáo khớp trong cả 12 cặp dựng mới sau khi đổi gain. Kiểm ca thiếu dung lượng và hủy sau khối đầu, không để lại tệp dở.
- Sáu cặp mỗi cấu hình, bản phối tổng hợp 1,2 giây trên Linux: CPU bước mã hóa trung vị 32,023 → 21,472 ms với ba WAV 48 kHz và 31,379 → 19,243 ms khi thêm một WAV 44,1 kHz. Tổng thời gian dịch vụ nhanh hơn ở 5/6 cặp cho từng ca; không lấy số giảm của bước mã hóa làm mức tăng tốc toàn app. Đỉnh cấp phát riêng khối đóng gói tăng khoảng 24 KiB, không nhân theo số kênh.
- Tiếp theo: đối chiếu lần dựng dài và thử macOS thật; chưa đo tốc độ hay nghe qua thiết bị trên Mac.

## 15/12/2026 · 0.1.43, phân biệt Mute/Solo cho kênh trùng tên
- Nhãn trợ năng của Mute/Solo ghi cả số thứ tự hiện tại và tên kênh trên Dòng thời gian và Bàn mix. Không đổi chữ, kiểu nút, thứ tự Tab hoặc cách gửi lệnh.
- NSH Web/Linux 1024 × 660 với 16 WAV tổng hợp: hai kênh Jazz số 15 và 16 có nhãn khác nhau. Dùng Enter trên nút Mute số 16 gửi đúng một lệnh cho kênh đó. Kênh 15, Master và nguồn WAV nguyên; không dựng lại. Kiểm tên dài, gỡ và đổi thứ tự.
- Chưa thử VoiceOver hoặc macOS; hình chụp chỉ cho thấy vị trí nút, không chứng minh nội dung nhãn trợ năng.

## 15/12/2026 · 0.1.44, giữ phần cuối tên WAV dài
- Rút gọn phần đầu khi thiếu chỗ trong **Nguồn WAV**, giữ phần cuối tên để thấy STEM L.wav hay STEM R.wav. Không đổi tên thật, nhãn trợ năng, tệp nguồn hoặc lệnh nhập. Hai tên chỉ khác ở giữa vẫn có thể trông giống nhau nếu phần khác biệt bị rút gọn.
- Kiểm NSH Web/Linux ở 1024 × 660 và 1440 × 960, tên tiếng Việt và ký tự ghép: cả hai đuôi nhìn rõ. Chọn bốn tệp có một WAV lỗi: nhập nhóm vẫn không ghi dở, giữ lựa chọn và báo đúng tên lỗi. Bỏ R rồi nhập một lần, ba tệp còn lại giữ thứ tự. Kiểm cuộn và Tab qua 16 hàng, các vị trí và hành vi không thay đổi.
- Không đổi bộ trộn, API hoặc quyền MCP. Chưa kiểm hiển thị tên và VoiceOver trên macOS.

## 15/12/2026 · 0.1.45, giảm việc vẽ lại khi cuộn Dòng thời gian
- Mỗi hàng chỉ cập nhật theo điều kiện trong/ngoài khung khi điều kiện thật sự đổi. Không đổi giới hạn đọc sóng, độ phóng, thứ tự kênh, cách chọn hoặc dấu cắt.
- NSH Linux, 16 kênh, cùng tám bước cuộn: 244 → 32 thao tác giao diện, không sắp lại bố cục. Hai chu kỳ gồm 48 thao tác, bốn dạng sóng đã đọc: 6.546 → 5.698 thao tác, khoảng 13%; số lần commit, mục dựng và bố cục giữ nguyên. Lệnh vẽ trong 32 bước cuộn giảm 42.066 → 3.244 ở ca có đo riêng; đây không phải số khung hình hoặc số đo trên Mac.
- NSH Web/Linux với cầu nối thật, 1024 × 660 và 1440 × 960: 10 ảnh đối chiếu khớp từng byte, giữ mức phóng/vị trí và không đọc lại sóng khi cuộn. Bài 4 dạng sóng dùng fixture NSH riêng. Chưa kiểm FPS hoặc thiết bị macOS.

## 15/12/2026 · 0.1.46, nói rõ tệp nào không còn trong danh sách
- Khi cầu nối báo nguồn đổi trong lúc nhập nhóm và lần làm mới sẵn có xác nhận dự án chưa đổi, **Nguồn WAV** có thể ghi tên tệp đã chọn không còn trong danh sách và số lựa chọn hiện còn. Không suy đoán tệp bị xóa hoặc tự gửi lại yêu cầu. Nếu không xác nhận được, giữ hướng dẫn chung.
- Kiểm NSH Web/Linux 1024 × 660: Piano tổng hợp đổi tên đúng trước lúc ghi, HTTP 409, dự án giữ nguyên và còn ba lựa chọn đúng thứ tự. Khôi phục tên rồi tự chọn lại và nhập thành công. Ca đồng thời có kênh mới làm giảm sức chứa chỉ báo bỏ bớt lựa chọn, không nói tệp mất. Kiểm thêm nguồn giữ tên, lỗi lại trạng thái, phản hồi không rõ, Unicode và thông báo chỉ dùng tên tệp.
- Không thêm yêu cầu làm mới, đổi API, ghi âm thanh hay thay phạm vi MCP. Chưa kiểm macOS.

## 15/12/2026 · 0.1.47, giữ mốc mẫu khi thu rồi phóng
- Nút thu/phóng dùng mốc nguyên theo mẫu ở giữa vùng hiện tại đã phóng. Bề rộng chẵn/lẻ không làm cộng dồn sai số. Từ toàn bài vẫn dùng clip đang chọn hoặc điểm phát làm neo; nếu phải kẹp ở đầu/cuối bài, dùng tâm mới, không nhớ một vùng ẩn.
- NSH Linux với dự án 64 ô và BPM 181/191/199/127: kiểm sáu vòng đổi mức phóng, vùng ngắn 200 ms, hai đầu bài, đổi cỡ cửa sổ và đóng/mở bảng chỉnh. Với mẫu 127 BPM gần ô 63, vùng [5623937,5669291) giữ nguyên qua 6 vòng thay vì trôi 6 mẫu. Đây là mốc vùng hình học, không khẳng định phát ở vị trí ngoài giới hạn fixture. Kiểm thêm các mốc tua dưới 60 giây bằng fixture đồng hồ.
- Nút Vừa clip, click thước, pan, snap, cách xuất và âm thanh không đổi. Nhãn phách lệch ở một số BPM lẻ là việc riêng; chưa kiểm macOS.

## 15/12/2026 · 0.1.48, nhãn phách theo đúng mốc mẫu
- Chỉ đổi cách tính nhãn ô nhịp/phách: dùng mẫu gần nhất theo đồng hồ phát và các biên đã làm tròn của thước, không chuyển sang ô ngoài bài ở cuối dự án. Không sửa vị trí, lệnh tua, snap, âm thanh hay xuất.
- Kiểm 35.955 ranh giới ở 60–200 BPM (trước, đúng và sau một mẫu), đầu/cuối bài và lệnh tua tại BPM 96/120/181/191/199. NSH Web/Linux với nguồn đồng hồ im lặng: ở ô 31 tại 181 BPM, vị trí 1.909.392 mẫu không đổi, nhãn 30 : 4 thành 31 : 1 khi bấm tua hoặc thước. Không ghi dự án.
- Nhãn phản ánh mốc trình phát trả về, không bảo đảm độ chính xác của thiết bị tua. Chưa kiểm native macOS; sau đó ưu tiên kiểm độc lập độ dài/điểm cắt khi xuất đoạn ở BPM lẻ.

## 15/12/2026 · 0.1.49, giữ đúng kênh khi chuyển từ chuột sang bàn phím
- Khi bấm nút tên kênh trong **Bàn mix**, đưa focus đến chính nút đang bấm như trong Dòng thời gian. Không tự dời focus khi đổi trang, đồng bộ nền hoặc nhấn Mute/Solo. Bấm tên không ghi dự án.
- NSH Web/Linux 1024 × 660, dữ liệu tổng hợp: khi Mute của Drums đang có focus, chọn Bass bằng chuột rồi Enter hoặc Space. Bản cũ gửi lệnh tắt Drums; bản mới không gửi. Tab rồi Enter chủ động gửi đúng một lệnh cho Bass. Kiểm 16 kênh và tên trùng: chọn lại, đồng bộ nền và vị trí cuộn ổn định; dùng Tab đúng kênh.
- Không đổi phối, DSP, đầu ra hoặc thứ tự kênh. Chưa kiểm focus native, VoiceOver hoặc phát âm thanh macOS.

## 15/12/2026 · 0.1.50, giữ dải ô nhịp khi xuất WAV hoặc đo LUFS
- Giữ chữ trong hai ô **Xuất theo ô nhịp** qua lúc chờ xuất toàn bài hoặc đo âm lượng, nếu dự án và bản nghe thử còn khớp. Chỉ giữ nháp trong bảng đang mở, giữ nguyên điều kiện bật nút và xác thực khi gửi. Không tự xuất. Khi dự án, lưới, bản nghe thử đổi, mất xác thực hoặc tác vụ bị ngắt thì bỏ bản nháp.
- NSH Web/Linux với cầu nối thật và nguồn tổng hợp 199 BPM: dải 2→2 giữ sau xuất toàn bài; dạng nhập 02→2 giữ sau Đo LUFS. Chỉ sau lần bấm rõ ràng mới xuất dải [57889,115779) hoặc [0,57889); hai đoạn ghép khớp từng byte với PCM master. Không đọc thêm nguồn để xuất đoạn và chỉ dựng lần nghe thử ban đầu.
- Kiểm hồi quy khi mở lại bảng, đổi dự án/bản nghe thử, lỗi, mất kết nối, thay lưới và nhập dở. Không đổi bộ trộn, phát, xuất hoặc quyền MCP. Chưa kiểm native macOS.

## 15/12/2026 · 0.1.51, giảm công xử lý đuôi WAV đã hết mẫu
- Chỉ với kênh WAV có EQ phẳng và không gửi vào vang, bỏ phép cộng từ khối hoàn toàn nằm sau mẫu cuối. Giữ nguyên khối có điểm kết thúc, cắt và mờ, đuôi EQ/vang, nhạc cụ tổng hợp, xác minh nguồn và kiểm hủy.
- Tám cặp chạy xen kẽ trên cùng máy Linux: khoảnh 2 giây chứa 16 WAV stereo (một nền phủ kín và 15 stem ngắn chồng nhau từ 0,40 s, 44,1/48/96 kHz) giảm trung vị CPU 365,50→275,22 ms và thời gian 365,87→275,24 ms, khoảng 25% trong ca này. Đo đường xuất tệp mới gồm kiểm SHA và ghi đĩa, không gồm HTTP. Hai đối chứng 16 stem phủ kín và 4 kênh thường không có mức tăng tốc đáng kể.
- Kiểm WAV, báo cáo và 96 đỉnh khớp từng byte, cùng lượng mẫu đọc và số lần kiểm hủy. Xác minh nguồn, lỗi đọc/lỗi đĩa, trim/fade/phần đuôi và các mốc ngay trước/sau ranh giới khối, cả Python tiêu chuẩn và chế độ NumPy tùy chọn. Đây không phải số đo phát nhạc trực tiếp hay hiệu năng macOS.

## 15/12/2026 · 0.1.52, giữ lời nhắc xuất lại khi đo WAV cũ
- Khi lượt **Đo LUFS** bị từ chối và ngay lần đồng bộ sẵn có xác nhận đúng bản xuất cũ không còn hợp lệ, giữ lời khuyên “Bản xuất đã thay đổi. Hãy xuất lại trước khi đo.” Phần thông tin bản xuất mô tả hiện không có tệp khả dụng, thay vì khẳng định chưa từng xuất. Không tự suy đoán nguyên nhân hoặc tự xuất, đo hay thử lại.
- Kiểm NSH Web/Linux với cầu nối thật và WAV tổng hợp: dời bản xuất đang chờ đo, nhận thông báo đúng ngay. Kết quả cũ và nút sao chép bị gỡ, bản nghe thử giữ nguyên. Xuất lại và đo do người dùng bấm; WAV khớp từng byte, đo −20,2 LUFS ở ca thử.
- Kiểm đối chứng bản xuất thay thế, lỗi chung, máy bận, mất kết nối, phản hồi thiếu dữ liệu hoặc khác dự án. Số yêu cầu, quyền MCP, âm thanh và cách đo giữ nguyên. Chưa kiểm trên macOS.

## 15/12/2026 · 0.1.53, hủy thanh trượt khi đổi kênh
- Giữ Trái / phải, chuyển sang kênh khác bằng Tab/Enter rồi thả: bỏ thao tác đang kéo, không đổi kênh cũ hay mới (kể cả tên trùng). Cũng bỏ thao tác cũ khi đồng bộ, Hoàn tác, đổi màn hình hoặc bị hủy. Kéo cùng kênh vẫn lưu một lần; không tự dựng thử.
- Kiểm NSH Web/Linux và cầu nối thật với WAV mono/stereo tổng hợp: kênh thứ hai giữ R50 thay vì bị đẩy nhầm sang R80, chênh 7,19 dB ở kênh trái. Bản nghe thử và WAV xuất trùng byte, nguồn không đổi. Không thay phép trộn; chưa chạy trên macOS thật.
- Còn nợ: NSH Web có thể mất tiêu điểm của thanh trượt sau bước mũi tên đầu khi chờ đồng bộ. Bản này không ép trả tiêu điểm hoặc nới khóa an toàn; kiểm riêng cách giữ tiêu điểm mà không giành quyền từ điều khiển khác.

## 15/12/2026 · 0.1.54, giữ tiêu điểm fader qua bước phím trên Web
- NSH Web không bỏ tiêu điểm ở thanh gain/pan đang lưu thay đổi do chính phím của nó. Thanh đó báo “Đang lưu” và vẫn từ chối các thao tác trong lúc chờ; các khóa khác vẫn vô hiệu điều khiển như cũ. Không xếp hàng phím, không tự trả tiêu điểm và không tự dựng thử.
- Kiểm NSH Web/Linux và cầu nối thật với hai kênh WAV cùng tên: ba lần nhấn cách nhau một lần lưu, Tab và đổi kênh khi phản hồi đang chờ, thử kéo trong khóa. Giữ kiểm thử thao tác cũ bị hủy và không sửa bộ trộn. Chưa kiểm macOS native hoặc VoiceOver.

## 15/12/2026 · 0.1.55, giữ lỗi tệp WAV trong nhóm nhập
- Với phản hồi 400 được cầu nối nhận dạng là lỗi đọc tệp đã chọn, báo tên tệp và cách bỏ chọn hoặc xuất lại WAV PCM. Bỏ tệp lỗi, hủy hoặc rời màn hình không mang theo cảnh báo này. Không thay cách hiển thị thông báo giao dịch chưa xác nhận, xung đột hay lỗi chung.
- Kiểm NSH Web/Linux: nhóm ba tệp có một WAV bị cắt ngắn không ghi kênh. Bỏ tệp lỗi và nhập hai tệp trong một lần lưu. Bản xuất 96.000 khung stereo PCM24/48 kHz khớp bản nghe thử; nguồn, lịch sử và bản nghe cũ giữ đúng vòng đời. Mục Công việc tóm tắt phần đã kiểm và những việc còn chờ Mac.

## 15/12/2026 · 0.1.56, đọc lại tình trạng sau khi mất phản hồi nhập nhóm
- Khi chưa biết kết quả, giữ cảnh báo. Bỏ đối chiếu bằng Hủy không gửi thêm lệnh; nếu dữ liệu khác dự án đã chặn thao tác, cần làm mới trước khi ghi tiếp. Xóa hết kênh cũ không khóa một dự án còn đọc được. Chỉ đổi sang “Các tệp đã có trong dự án” nếu đọc được trạng thái cùng dự án và đối chiếu được đủ nguồn WAV cùng các kênh riêng. Nút Về Dòng thời gian không ghi dự án; thông báo không khẳng định giao dịch trước đã thành công.
- Kiểm NSH Web/Linux và cầu nối thật: mất phản hồi trước/sau khi ghi, chưa đủ kênh và nguồn biến mất. Không tự gửi lại hay dựng. Giữ kiểm tra lỗi WAV 400, cảnh báo lỗi lưu/mạng, Hoàn tác và vòng đời bản nghe thử; chưa kiểm macOS native.

## 15/12/2026 · 0.1.57, đọc lại bản xuất khi mất phản hồi
- Khi chưa nhận được phản hồi Xuất WAV toàn bài, đọc trạng thái qua cầu nối. Chỉ báo có WAV mới trong dự án nếu lần xuất đã hoàn tất, mã và đường dẫn khác bản cũ, đúng phiên, revision và bản nghe thử. Không khẳng định đó là giao dịch trước, không tự xuất hay dựng lại.
- Nếu vẫn bản cũ hoặc không đọc được trạng thái, giữ cảnh báo và chỉ dẫn kiểm tra trước khi thử thủ công. Kiểm NSH Web/Linux với WAV tổng hợp, mất phản hồi, lệnh chưa đến, trạng thái không khớp và mất kết nối. Không đổi logic xuất đoạn/đo LUFS, định dạng hay native đã xác minh.

## 15/12/2026 · 0.1.58, chỉ đúng thư mục khi không ghi được WAV
- Xuất WAV toàn bài báo bằng tiếng Việt khi lỗi hệ điều hành chỉ ra đích Exports/ không ghi được. Không hiện đường dẫn riêng, không gán lỗi nguồn hoặc lỗi chưa xác định thành lỗi Exports/, không đổi quyền hay tự thử lại.
- Kiểm NSH Web/Linux với thư mục Exports/ của dự án thử bị cấm ghi thực sự. Giữ bản WAV cũ, đường dẫn và bản nghe thử. Khôi phục quyền rồi bấm xuất một lần có WAV stereo PCM24/48 kHz, 96.000 khung đúng như bản nghe thử. Mục Công việc phân biệt API chọn tệp trong NSH 0.9.0 với giới hạn đọc WAV và phần native chưa kiểm chứng; cách nhập Inputs/ không đổi.

## 15/12/2026 · 0.1.59, giữ bản nghe khi đổi giữa hai màn hình chỉnh
- Tua từ thước trước lần phát đầu không còn gắn trình phát vào riêng Dòng thời gian. Đổi sang Bàn mix rồi quay lại hoặc phóng vùng giữ nguyên trình phát, vị trí và tùy chọn Lặp cả bài. Dừng, hết tệp khi tắt lặp, đổi bản nghe hoặc rời màn hình chỉnh vẫn giải phóng trình phát.
- Kiểm NSH Web/Linux với cầu nối thật và hai WAV tổng hợp: nghe qua mốc lặp, tắt lặp rồi hết tệp, dừng ngay sau mốc lặp và bấm Phát lại. Không dựng thêm hoặc ghi dự án do thao tác phát. Chưa kiểm macOS native hoặc thiết bị phát thật.

## 15/12/2026 · 0.1.60, chỉnh Fade liên tiếp bằng bàn phím
- **Fade vào** và **Fade ra** giữ tiêu điểm trên NSH Web khi chính thanh đó đang lưu bước phím. Không xếp hàng phím đang bận hoặc lấy lại tiêu điểm sau Tab/đổi kênh/màn hình. Bước, mốc mẫu cũ và quy tắc làm tròn giữ nguyên.
- Kiểm NSH Web/Linux với hai WAV tổng hợp cùng tên: bước phím đúng kênh, xung đột không tự gửi lại, Hoàn tác trả PCM về đúng từng byte. Không đổi bộ trộn, quyền hay lời hứa về native macOS và thiết bị thật.

## 15/12/2026 · 0.1.61, phân biệt hai kênh cùng tên khi điều hướng
- Nút chọn kênh và thanh âm lượng có số thứ tự cùng tên ở Dòng thời gian và Bàn mix, theo quy ước đang dùng cho Tắt tiếng và Solo. Tên hiển thị và mã định danh kênh không đổi.
- Kiểm bằng NSH Web/Linux ở 1024×660 với hai WAV cùng tên Jazz: đổi màn hình và chọn kênh không ghi dự án; một bước phím chỉ chỉnh kênh thứ hai. PCM bản nghe thử giữ nguyên từng byte so với 0.1.60 trên cùng fixture; chưa kiểm macOS native hay VoiceOver.

## 15/12/2026 · 0.1.62, chỉnh EQ và độ vang liên tiếp bằng bàn phím
- Âm trầm, Âm cao và Độ vang giữ tiêu điểm trên NSH Web khi chính thanh đó đang lưu bước phím. Bước phím lúc bận không ghi thêm; khi Tab hoặc chủ động đổi kênh, ứng dụng không giành lại tiêu điểm.
- Kiểm trên NSH Web/Linux với cầu nối cục bộ và WAV tổng hợp: mỗi thanh nhận hai bước riêng cho đúng kênh; không đổi bước, bộ trộn, nội dung nguồn hay quyền. Chưa kiểm VoiceOver, macOS native hoặc thiết bị phát.

## 15/12/2026 · 0.1.63, chỉnh mốc vào liên tiếp bằng bàn phím
- Thanh Vào lúc giữ tiêu điểm trên NSH Web khi chính nó đang lưu một bước phím. Bấm lúc bận không ghi thêm, Tab hoặc đổi kênh không bị giành lại tiêu điểm. Các nút 10 ms và về đầu bài giữ nguyên.
- Kiểm trên NSH Web/Linux với cầu nối cục bộ: hai bước 480 mẫu cho đúng kênh; Hoàn tác lần lượt về 480 rồi 0. Không thay dấu thời gian trong WAV nguồn, giới hạn đặt clip, bộ trộn hay quyền. Chưa kiểm macOS native, VoiceOver hoặc thiết bị thật.

## 15/12/2026 · 0.1.64, chỉ cách nghe lại sau lỗi
- Lỗi mở âm thanh chỉ dẫn bấm **Phát** để thử lại và giữ lựa chọn xuất WAV thủ công, không đoán lỗi ở thiết bị. Nếu yêu cầu xác minh lúc bấm Phát thất bại, nhắc **Đồng bộ** rồi nhấn Phát khi nút đã bật; thước/tổng quan không hướng dẫn tua hay dựng khi đang chờ đồng bộ.
- Kiểm NSH Web/Linux với cầu nối cục bộ: chặn riêng media và riêng yêu cầu trạng thái; bản vẫn hợp lệ thì thử lại không dựng và xuất trùng byte. Thay thiết lập hoặc thay WAV cùng tên thì không phát tiếp bản cũ; chưa kiểm macOS native, VoiceOver hay thiết bị thật.

## 15/12/2026 · 0.1.65, báo đúng lần dựng hoặc xuất bị từ chối
- Chỉ khi không giành được lượt dựng của dự án, lệnh Dựng thử/Dựng lại và Xuất WAV toàn bài báo lần trước chưa bắt đầu, bằng tiếng Việt và đúng nút thử lại. Thông báo không nói tác vụ kia còn chạy; Đồng bộ hoặc Phát không tự dựng hay xuất.
- Kiểm hai tiến trình NSH Web/Linux riêng với một dự án tổng hợp: hai lệnh trùng lượt bị từ chối, vẫn phát bản còn khớp. Sau đó thử lại thủ công; bản xuất cũ giữ nguyên, bản xuất mới trùng byte. Đây là thử từ chối an toàn, không xác nhận chỉnh đồng thời, macOS native hay thiết bị thật.

## 16/12/2026 · 0.1.66, hiện số kênh trong Bàn mix
- Trước đây, hai hàng cùng tên, vị trí và thông số chỉ phân biệt bằng thứ tự hoặc nhãn trợ năng. Bàn mix nay hiện 01, 02… trong nút chọn kênh như Dòng thời gian, không thêm nút hay đổi nhãn trợ năng.
- Số lấy từ thứ tự hiện hành, không lưu vào dự án và không dùng làm đích chỉnh. Gỡ kênh làm các hàng sau dồn số; thêm lại kênh ở cuối theo thứ tự mới. Không đổi âm thanh, tệp nguồn, ID kênh hay quyền MCP.
- Kiểm NSH Web/Linux 1024 × 660 và 1440 × 900: hai kênh Jazz cùng vào 0 giây có số riêng, tên dài vẫn rút gọn, nhãn trợ năng giữ tên kênh đầy đủ. Qua cầu nối thật, tắt tiếng Jazz số 2 chỉ sửa đúng kênh; Hoàn tác và dựng lại khôi phục WAV từng byte. Chưa kiểm native macOS hoặc VoiceOver.

## 16/12/2026 · 0.1.67, giữ tiêu điểm Mute/Solo trên Web
- Trước đây, khóa khi lưu làm Mute/Solo mất tiêu điểm sau Enter hoặc Space; muốn bật/tắt lần hai phải Tab trở lại. Bàn mix và Dòng thời gian nay giữ tiêu điểm của nút tự lưu, nhưng chặn yêu cầu chồng, phím lặp và lượt nhấn bắt đầu khi đang bận.
- Tab, chuyển kênh hay đổi màn hình không bị kéo về nút cũ. Khi xác nhận thay đổi, trạng thái bật/tắt có trong cây trợ năng Chromium. Không đổi logic phối, đầu ra WAV, ID kênh hay hành vi nút native.
- Kiểm NSH Web/Linux 1024 × 660 và 1440 × 900: bấm hai lần không cần Tab lại, gỡ đích hoặc xung đột chỉ làm mới theo luồng cũ, không thử lại tự động. Hoàn tác Mute khôi phục WAV từng byte với ba lần dựng fixture. Chưa kiểm native macOS hoặc VoiceOver.

## 16/12/2026 · 0.1.68, xác minh lại bản xuất toàn bài khi gián đoạn
- Khi mất trạng thái hoặc đang kiểm tra lần xuất WAV chưa nhận phản hồi, Bản xuất tạm ẩn đường dẫn và nút sao chép/đo bản toàn bài thay vì coi kết quả cũ là hiện tại. Nút **Đồng bộ** hiện tên khi mất kết nối. Một lần đọc hợp lệ có thể khôi phục bản cũ còn khớp hoặc hiển thị bản mới đã được xác minh; không tự gửi lại lệnh xuất/đo.
- Kiểm NSH Web/Linux qua cầu nối thật với 16 stem PCM24 tổng hợp, mất phản hồi trước và sau khi lưu, cùng trường hợp thay tệp WAV cùng kích cỡ khi đang mất trạng thái. Không thay bộ trộn, dữ liệu WAV hay quyền MCP. Chưa kiểm macOS native hoặc thiết bị thật.

## 16/12/2026 · 0.1.69, hướng dẫn đúng khi đổi kênh lúc cắt
- Khi chỉ đổi kênh trong lượt xác minh lúc thả, hủy lượt cắt và nhắc kéo lại tay nắm nếu bản dựng vẫn khớp. Nếu bản dựng hoặc nguồn thật sự đổi, giữ yêu cầu dựng lại. Không thêm yêu cầu mạng hay nới điều kiện ghi.
- Kiểm NSH Web/Linux với hai WAV tổng hợp 44,1 và 96 kHz: chuyển kênh chỉ đọc một lần; lượt mới cắt đúng kênh. Thay WAV cùng kích cỡ vẫn loại bản nghe thử cũ. Ba cặp WAV nghe thử và xuất trùng từng byte. Chưa kiểm macOS native hoặc thiết bị phát.

## 16/12/2026 · 0.1.70, trạng thái trợ năng của Lặp cả bài
- Trên Web, **Lặp cả bài** có trạng thái nút bật/tắt, thay vì chỉ đổi màu và dùng trạng thái mục được chọn. Cùng tên, giao diện và thao tác ở Dòng thời gian và Bàn mix; giữ nguyên nhánh native.
- Đối chiếu cây trợ năng Chromium và cầu nối thật: Enter, Space, chuyển màn hình lúc tải WAV và lặp về đầu giữ đúng cùng bản nghe thử. Không ghi dự án, dựng lại hay đổi nguồn; chưa kiểm macOS native, VoiceOver hoặc thiết bị phát.

## 16/12/2026 · 0.1.71, giữ kênh đang chỉnh khi kết quả nhập WAV về muộn
- Nếu đã rời Nguồn WAV, bản phối vẫn nhận đủ kênh mới nhưng không tự chọn kênh khác. Nếu vẫn ở màn đã gửi lệnh, vẫn chọn kênh mới đầu tiên. Không thay cách xác nhận, chống gửi lại hoặc kiểm nguồn.
- Kiểm NSH Web/Linux với cầu nối thật và 12 → 14 → 16 kênh WAV tổng hợp, trả phản hồi sau khi chọn kênh khác ở Bàn mix. Giữ thứ tự chọn, tệp nguồn và thiết lập kênh cũ. Thêm thành công làm bản nghe thử cũ hết hiệu lực đúng như trước. Chưa kiểm macOS native hoặc thiết bị phát.

## 16/12/2026 · 0.1.72, dùng bàn phím với Nén nhẹ
- Nút Nén nhẹ trên Web giữ tiêu điểm khi chính Enter hoặc Space gửi lệnh lưu, và báo trạng thái bật/tắt đã xác nhận. Nếu chuyển tiêu điểm hoặc đổi màn hình, lần lưu không kéo tiêu điểm quay lại. Phím lặp trong lúc lưu không tạo thêm lệnh.
- Kiểm Dòng thời gian, Bàn mix và Bản xuất trên NSH Web/Linux, với cầu nối thật và WAV tổng hợp 44,1 / 48 / 96 kHz. Không đổi cách nén, bảo vệ đỉnh, xuất WAV hoặc đo LUFS/true peak. Nhánh native giữ nguyên; chưa kiểm qua thiết bị Mac.

## 16/12/2026 · 0.1.73, giữ kênh đang chỉnh khi thêm một WAV
- Thêm một tệp vẫn cập nhật dự án khi thành công, ngay cả khi người dùng đã rời Nguồn WAV. Chỉ chọn kênh mới nếu vẫn ở đúng màn đã gửi yêu cầu. Quay lại một màn Nguồn WAV mới không đổi lựa chọn gần nhất. Không đổi luồng thêm nhóm.
- Kiểm NSH Web/Linux với cầu nối thật, từ 15 lên 16 kênh WAV tổng hợp. Kênh mới đúng nguồn, một yêu cầu nhập, thiết lập kênh cũ và tệp nguồn không đổi. WAV xuất khớp từng byte bản nghe thử và bản trước với cùng nguồn/cấu hình. Chưa kiểm macOS native hay thiết bị phát.

## 16/12/2026 · 0.1.74, xác định kênh khi phần cuối clip vượt bản phối
- Khi hai WAV cùng hiện tên Jazz, cảnh báo chỉ ghi Jazz ngay cả lúc đang chọn kênh khác. Ghi số thứ tự theo ID kênh trong cảnh báo riêng và chi tiết từng clip, cả nhãn đọc màn hình. Giữ tên duy nhất, cách tính phần dư, luồng lưu và kết quả âm thanh.
- Đối chiếu cùng dự án WAV tổng hợp trên NSH Web/Linux ở 1024 × 660 và 1440 × 900: dịch 10 ms tạo 480 mẫu vượt cuối bài. Cảnh báo trước và sau dựng khớp nhau; hoàn tác đúng kênh kể cả khi đã đổi lựa chọn. Không tự dựng lại; dựng và xuất thủ công sau hoàn tác khớp bản cũ từng byte. Chưa kiểm native hay thiết bị phát.
- Kết thúc thử khả thi bộ chọn WAV trên Web với NSH 0.9.0: ứng dụng thử chỉ lấy lát 44 byte nhưng host vẫn đọc đủ 8.640.044 byte của WAV tổng hợp 30 giây rồi sao chép dữ liệu sang WebAssembly. Giới hạn chọn tính theo từng tệp; đây không phải số đo RAM. Giữ Inputs/, không thêm quyền. Chỉ thử lại khi có đường giới hạn trước khi đọc hoặc sao chép theo khối; chưa có kết luận về bộ chọn macOS.

## 16/12/2026 · 0.1.75, hướng dẫn khi true peak vượt 0
- Kết quả đo của đúng bản WAV hiện hành hiển thị lời nhắc riêng nếu true peak trên 0 dBTP: hạ âm lượng Master, xuất WAV mới rồi đo lại; hạ thêm nếu đỉnh WAV chưa đổi. Bảo vệ đỉnh mẫu không ngăn được đỉnh giữa các mẫu. Không suy ra bản xuất an toàn từ 0,0 dBTP hay kết quả chưa xác minh.
- Không đổi bộ trộn, ngưỡng bảo vệ, nội dung WAV, phép đo hay quyền. Kiểm giao diện NSH Web/Linux bằng WAV tổng hợp và cầu nối thật; chưa kiểm native hay thiết bị phát.

## 16/12/2026 · 0.1.76, xác minh lần lưu mix mất phản hồi
- Tạm khóa Phát, lưu và công cụ của bản xuất khi chưa biết thay đổi đã được ghi chưa. Đọc trạng thái một lần, không gửi lại lệnh. Nếu lần đọc thất bại, thông báo tiếng Việt hướng dẫn Đồng bộ. Không nhận một lần lưu chưa xác nhận là thao tác Hoàn tác.
- Đối chiếu NSH Web/Linux với hai WAV tổng hợp qua cầu nối thật: từ chối ghi vào thư mục tạm chỉ đọc giữ nguyên bản cũ; mất phản hồi sau khi đã lưu làm ẩn bản cũ cho đến khi xác minh được trạng thái. Không tự dựng, phát hoặc xuất. WAV đã xuất còn nguyên; không đổi phép đo true peak hay quyền. Chưa kiểm native hay thiết bị phát.

## 16/12/2026 · 0.1.77, giữ dạng sóng đã đọc khi chọn clip ngoài bài
- Trước đây, nút Đọc dạng sóng nguồn vẫn gửi yêu cầu cho clip bắt đầu ngoài bản phối. Phản hồi không có mẫu làm mất dạng sóng đã đọc ở các kênh khác. Tắt nút ngay tại mốc cuối bài, hướng dẫn đưa clip vào bản phối. Không đổi cảnh báo phần dư của clip còn mẫu, cách đọc hay cách dựng.
- Kiểm NSH Web/Linux và cầu nối thật với hai kênh Jazz trùng tên và Piano: phạm vi chứa 10.593 mẫu, hai fade chồng đúng phạm vi; giữ dạng sóng của Jazz và Piano khi chọn kênh còn lại nằm ngoài bài. Đưa kênh đó về đầu bài để đọc; hoàn tác rồi dựng thủ công khớp bản cũ từng byte. Chưa kiểm native hay thiết bị phát.

## 16/12/2026 · 0.1.78, giữ dạng sóng khi đồng bộ lúc đang đọc
- Trước đây, một lượt đồng bộ nền giữa lúc đọc dạng sóng thứ ba có thể xóa hai dạng sóng đã đọc. Cầu nối giữ kết quả cũ đã xác minh đến khi kết quả mới hoàn tất. Vẫn kiểm đúng nguồn và phạm vi trên mỗi lượt đọc trạng thái; không hiện kết quả đọc dở.
- Kiểm với NSH Web/Linux đóng gói và ba WAV tổng hợp. Khi đổi tệp nguồn giữa lượt đọc, dạng sóng cũ bị thu hồi, kết quả đang đọc không được công bố và URL nghe thử cũ hết hiệu lực. Không đổi bộ trộn, quyền, WAV nguồn hoặc WAV đã xuất. Chưa kiểm native hay thiết bị phát.

## 16/12/2026 · 0.1.79, ghi đúng nghĩa của thanh đỉnh Master
- Stem mono Solo pan hết phải cho kênh trái im tuyệt đối, nhưng hai hàng của thanh Master vẫn từng sáng giống nhau vì cùng đọc một giá trị đỉnh mẫu chung. Thay bằng một thanh và ghi “Cao nhất L/R”, giữ nhãn Stereo cho định dạng, không gọi đó là đồng hồ trực tiếp hay đo riêng từng kênh.
- Chưa có bản dựng hợp lệ thì không hiển thị mức cũ. Kiểm NSH Web/Linux qua cầu nối thật, WAV tổng hợp stereo và mono, Solo/Mute, pan hết cỡ và hoàn tác khi chọn kênh trùng tên khác. Không đổi DSP, báo cáo, true peak, WAV hay quyền. Chưa kiểm native hay thiết bị phát.

## 16/12/2026 · 0.1.80, hủy kéo clip bằng Esc từ thanh phát
- Trước đây Esc chỉ hủy khi tiêu điểm đang ở trong Dòng thời gian: nếu vẫn ở nút Phát, thả chuột có thể lưu lượt kéo mà người dùng vừa định hủy. Dùng phím tắt của ứng dụng nhưng chỉ áp lên lượt kéo đang giữ, không lấy tiêu điểm hoặc chặn hành vi Esc khác. Hỗ trợ thân clip và tay nắm thật, có nhắc Esc trong vị trí dự kiến.
- Bản NSH đóng gói qua Web/Linux: kiểm với hai kênh Jazz trùng tên, nút Phát và thao tác cuộn, giữ đúng kênh và WAV gốc. Chưa kiểm phím hay âm thanh qua thiết bị macOS.

## 16/12/2026 · 0.1.81, xác minh đường dẫn WAV trước khi sao chép
- Sau khi người dùng dời WAV trong Finder hoặc trình quản lý tệp, nút Sao chép có thể còn nhìn thấy bản cũ đến lượt đọc trạng thái tiếp theo. Nay chỉ ghi vào clipboard sau một lần xác minh đúng đường dẫn, mã bản xuất và revision. Không tự sao chép tệp thay thế, đo, dựng hay xuất lại.
- Kiểm trên NSH Web/Linux và dịch vụ thật với WAV tổng hợp: tệp đã dời còn nguyên, đường dẫn cũ không được chép; nếu bản xuất vẫn khớp thì sao chép bình thường. Việc xác minh không phải là bảo đảm tệp sẽ không bị dời tiếp. Chưa kiểm clipboard macOS native.

## 16/12/2026 · 0.1.82, phản hồi sao chép thuộc đúng bản WAV
- Nếu hệ thống trả kết quả sao chép muộn khi đang xuất bản WAV khác, không gắn lời xác nhận hoặc lỗi của đường dẫn cũ vào bản mới. Không mang phản hồi sao chép sang Bàn mix hoặc lần mở Bản xuất kế tiếp. Lỗi sao chép của đúng tệp vẫn hiện ngay trong Bản xuất.
- Kiểm cả hai thứ tự trên NSH Web/Linux với dịch vụ thật và hai tệp khác mã dù cùng revision. Dữ liệu clipboard có thể đã nhận đường dẫn được yêu cầu trước đó; không ghi lại hoặc xóa clipboard vì một thông báo đến muộn. Không thay engine, cách xác minh trước khi sao chép hoặc tệp WAV gốc. Chưa kiểm macOS native.

## 16/12/2026 · 0.1.83, hướng dẫn khi WAV nguồn thực sự vắng
- Khi dựng hoặc xuất toàn bài thất bại vì không tìm thấy đúng WAV đã liên kết, trước đây giao diện chỉ gợi ý kiểm tra tệp và thư mục đích. Nay báo số kênh, chỉ cách khôi phục trong Inputs/ hoặc gỡ kênh trong Nguồn WAV. Chỉ dùng kết luận khi tệp đã vắng trong trạng thái dự án và lỗi mở chỉ đúng nguồn đó; không nêu đường dẫn riêng.
- Kiểm qua NSH Web/Linux với hai kênh Jazz trùng tên, WAV vắng, WAV hỏng, quyền đọc và danh sách 256 tệp. Khôi phục nguồn, dựng và xuất do người dùng bấm mới cho WAV khớp từng byte; không tự gỡ, tự thử lại, đổi engine hoặc sửa bản xuất đã có. Chưa kiểm native macOS.

## 16/12/2026 · 0.1.84, bỏ lời báo thiếu WAV khi nó không còn đúng
- Khi WAV trả lại đúng thư mục, lần đồng bộ nền đã nhận trạng thái mới nhưng trước đây footer vẫn giữ lời báo thiếu nguồn. Gắn lời báo này vào đúng tác vụ đã xác nhận nó; bỏ khi tác vụ không còn lỗi đó. Không xóa lỗi khác hoặc ngầm cho là WAV mới đọc được.
- NSH Web/Linux: kiểm hai lần đồng bộ nền khi nguồn còn vắng, khi WAV gốc trở lại, khi tệp hỏng xuất hiện ở tên cũ và khi đang có lỗi khác. Không tự dựng, phát, xuất hoặc thử lại; chỉ WAV dựng mới sau lệnh rõ ràng mới được dùng. Không đổi tệp nguồn hoặc các bản xuất cũ. Chưa kiểm macOS native.

## 16/12/2026 · 0.1.85, phân biệt nút thêm và gỡ WAV trong trình đọc màn hình
- Tên nút trợ năng ở Nguồn WAV trước đây chỉ là Thêm kênh hoặc Gỡ kênh, giống nhau giữa các hàng. Thêm tên WAV đầy đủ vào cả hai thao tác, với số kênh hiện tại cho Gỡ kênh. Giữ nguyên nhãn nhìn, ràng buộc khi đang lưu và thao tác theo đúng tham chiếu; không sửa nguồn hay bổ sung Hoàn tác cấu trúc.
- Kiểm qua NSH Web/Linux với hai kênh trùng tên, tên WAV tiếng Việt dài và hai khổ màn hình. Rời Dòng thời gian dừng bản đang phát; gỡ take 48 kHz và thêm take 96 kHz khác độ dài không ghi đè WAV. Chỉ hoàn tác được chỉnh vị trí sau khi thêm: bản xuất và bản nghe thử khớp lại từng mẫu. Chưa kiểm VoiceOver/native macOS hoặc thiết bị phát.

## 16/12/2026 · 0.1.86, Native Shell 0.10.0
- Nâng lên NSH ổn định 0.10.x; dùng CLI và runtime Web chính thức v0.10.0, commit 138a434. Đường truyền tín hiệu qua Wasm mới nằm trong runtime Web. Không đổi DSP, quyền, mô hình dữ liệu, Undo hay cách nhập WAV từ Inputs/.
- NSH 0.10 không còn ký app macOS mặc định; launcher giữ hành vi ad hoc cũ với `--sign -`. Đối chiếu lệnh và trợ giúp CLI, không tuyên bố đã ký hoặc chạy .app thật trên macOS.
- NSH 0.10 dồn Slider ChangeEnd về lúc nhả. Trên Chromium, phiên nâng thẳng có ChangeEnd nhưng không tạo được phiên chỉnh từ Change, nên nhấn phím không ghi. Đường fader Web mới giữ một giá trị tạm theo kênh và revision từ lúc nhấn tới lúc nhả, không gửi lặp hoặc lấy lại tiêu điểm. Kiểm các ca phím nhả bằng runner Web thật của NSH thay vì mô phỏng headless. Giữ đường xử lý chuột và native.
- Kiểm hai kích thước trên NSH Web/Linux đóng gói với cầu nối thật, WAV tổng hợp, phát/tua, điều khiển bàn phím và xuất PCM 48 kHz/24-bit. Chọn thư mục và kéo giữa các view không mở thêm chức năng nhập. Chưa kiểm VoiceOver, thiết bị phát hay tốc độ trên Mac.

## 17/12/2026 · 0.1.87, thông báo đúng khi danh sách WAV trống
- Màn hình thêm kênh và Nguồn WAV báo chưa thấy WAV phù hợp, thay vì nói Inputs/ không có tệp. Nêu giới hạn tên 180 ký tự và giữ cách Làm mới. Không thay điều kiện chọn tệp, dung lượng đọc, lỗi nhập hoặc hướng dẫn riêng cho kênh đã liên kết.
- Kiểm đối chứng 0.1.86 và 0.1.87 trên NSH Web/Linux 1024 × 660 và 1440 × 900, với cầu nối thật và WAV PCM tổng hợp tên 181 ký tự. Tên ngắn được liệt kê sau Làm mới và chỉ thêm khi bấm; giữ thông báo riêng cho kênh có nguồn vắng. Chưa kiểm native macOS hay VoiceOver.

## 18/12/2026 · 0.1.88, làm rõ WAV số nguyên khi nhập
- Nguồn WAV ghi rõ PCM số nguyên 16/24/32-bit và không nhận 32-bit float, cả trước khi thêm từng tệp lẫn khi chọn nhiều. Nếu tệp không đọc được, tên vẫn đúng theo phản hồi; có thể bỏ chọn hoặc xuất thành WAV PCM 24-bit, 48 kHz mới. Không kết luận lỗi do định dạng cụ thể.
- So NSH Web/Linux 1024 × 660 và 1440 × 900. Nhóm WAV tổng hợp int32 + float32 không ghi dở; bỏ float32 rồi thêm int32 tăng đúng một revision. Tệp nguồn không đổi. Không đổi parser, phối, bản xuất, Hoàn tác hay quyền. Chưa kiểm macOS native.

## 18/12/2026 · 0.1.89, dùng cú bấm thước cuối khi chờ tua
- Trong lúc **Tua đầu vùng** xác minh bản nghe thử, cú bấm thước cuối thay mốc cũ nếu vẫn cùng lượt mở Dòng thời gian, vùng và bản nghe thử. Không tự phát, dựng hay ghi dự án; các lượt đồng bộ khác vẫn khóa tua như trước.
- Bổ sung bài hồi quy theo dõi lệnh gửi tới trình phát mô phỏng, gồm tạm dừng, dừng, rời rồi quay lại, đổi vùng rồi khôi phục, đổi bản nghe thử và đồng bộ thất bại.
- Trên Chromium với NSH 0.10 Web/Linux đóng gói và WAV tổng hợp, lệnh trình phát ở 1024 × 660 chuyển từ 3,164 s sang 3,657 s; ở 1440 × 900 chuyển từ 3,164 s sang 3,658 s. Mỗi lượt dùng một lần đồng bộ, tua một lần trên cùng trình phát, không ghi dự án hay dựng lại. Lệnh Web làm tròn theo mili giây; bài NSH headless kiểm mốc mẫu trước khi gửi. Chưa xác minh trên macOS native, VoiceOver hay thiết bị phát thật.

## 19/12/2026 · 0.1.90, phạm vi chỉ báo đỉnh mẫu Master
- Bàn mix ghi **Cả bản dựng · L/R** cho đỉnh mẫu PCM cao nhất của toàn bản dựng đang khớp. Chỉ báo là đồ họa tĩnh, không đo tín hiệu tại đầu phát và không thay phép đo true peak dBTP trong Bản xuất.
- Tham khảo [Ardour 8.12](https://github.com/Ardour/ardour/blob/8.12/libs/ardour/meter.cc) (GPL-2.0-or-later) và [tài liệu metering](https://manual.ardour.org/meters/): Ardour có phép đo theo khối tín hiệu với độ rơi; Stillmix chỉ làm rõ chỉ báo đỉnh của bản đã dựng, không sao chép mã, thêm đồng hồ trực tiếp hay đổi xử lý âm thanh.
- Với cùng xung stereo tổng hợp có đuôi im lặng, Chromium/NSH 0.10 Web/Linux ở 1024 × 660 và 1440 × 900 hiển thị cùng −14,5 dBFS trước/sau khi sửa nhãn. Bản nghe thử và bản WAV xuất 48 kHz/24-bit trùng từng byte giữa hai bản trên fixture này. Chưa kiểm macOS native, VoiceOver hoặc thiết bị phát thật.

## 19/12/2026 · 0.1.91, phân biệt clip trùng tên trong Dòng thời gian
- Nhãn trợ năng của thân clip dùng chung cách gọi **Kênh 1 · Jazz**, **Kênh 2 · Jazz** với tên kênh và thanh âm lượng. Vẫn giữ thời điểm, độ dài và hướng dẫn chỉnh; số theo thứ tự sau khi gỡ kênh, còn thao tác nhắm cùng ID như trước.
- Tham khảo [danh sách kênh của Ardour](https://manual.ardour.org/ardours-interface/the-strips-list/) và [Ardour 8.12](https://github.com/Ardour/ardour/blob/8.12/gtk2_ardour/mixer_ui.cc) (GPL-2.0-or-later) về nhất quán giữa Editor và Mixer. Stillmix chỉ sửa nhãn, không thêm sắp xếp, sao chép mã hoặc thay xử lý âm thanh.
- Bài đối chiếu Chromium/NSH 0.10 Web/Linux dùng hai WAV tổng hợp tên Jazz cùng thời điểm và độ dài; kiểm Tab, mũi tên theo đúng ID, gỡ kênh riêng và WAV/PCM trước sau. Không suy ra cách VoiceOver đọc hay hành vi native macOS.

## 19/12/2026 · 0.1.92, xác định kênh của đỉnh mẫu trong Bàn mix
- Nhãn trợ năng chỉ báo đỉnh mẫu thêm số kênh hiện tại, phân biệt hai kênh cùng tên và cùng mức dBFS. Vẫn giữ ngữ cảnh sau EQ/pan, trước vang; không đổi chỉ báo Master, đường tín hiệu hay bộ đo.
- Tham khảo [Ardour 8.12 GainMeter](https://github.com/Ardour/ardour/blob/8.12/gtk2_ardour/gain_meter.cc) (GPL-2.0-or-later) về gắn số đo với từng kênh. Stillmix dùng số đo tĩnh từ bản dựng, không thêm peak hold, sao chép mã hay đổi âm thanh.
- Bài đối chiếu Chromium/NSH 0.10 Web/Linux dùng hai WAV tổng hợp cùng tên và mức đỉnh, rồi chỉnh riêng kênh 2. Kiểm nhãn, lần mất/khôi phục số đo, các tệp WAV trước/sau và giữ nguyên bản xuất cũ. Không suy ra cách trình đọc màn hình phát âm hoặc hành vi native macOS.

## 20/12/2026 · 0.1.93, làm rõ phạm vi WAV xuất đoạn
- Nút xuất theo ô nhịp, nút xuất vùng đang xem, biên nhận và trạng thái hoàn tất gọi tệp là đoạn của bản phối. Ghi rõ dùng bản nghe thử hiện tại và giữ Tắt tiếng/Solo; chọn một kênh không biến WAV thành tệp của riêng kênh đó.
- [Hộp thoại xuất của Ardour](https://manual.ardour.org/exporting/export-dialog/) tách khoảng thời gian và định tuyến. Đối chiếu [mã Ardour 8.12](https://github.com/Ardour/ardour/tree/8.12/gtk2_ardour) và [giấy phép GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING) chỉ để học khái niệm; không sao chép mã hoặc thêm tuỳ chọn đường tín hiệu.
- Ca đối chiếu Chromium/NSH 0.10 Web/Linux dùng Guitar, Piano, Trống tổng hợp ở 137 BPM. Kiểm ô nhịp 2 khi cả ba kênh hoạt động và khi chỉ Piano còn tín hiệu do Tắt tiếng/Solo, dù đang chọn Trống. Khoảng mẫu, WAV và tệp cũ không đổi vì lần chỉnh này chỉ sửa nội dung hiển thị. Chưa xác minh native macOS, VoiceOver hoặc thiết bị phát thật.

## 20/12/2026 · 0.1.94, báo rõ mất chỉnh sửa khi gỡ kênh WAV
- Nguồn WAV hiển thị cảnh báo trước thao tác. Tên trợ năng của nút Gỡ kênh ở cả hàng trong và ngoài danh sách nêu đúng kênh, giữ WAV gốc nhưng không thể khôi phục kênh đã gỡ bằng Hoàn tác. Thêm lại WAV vẫn tạo kênh mới ở thiết lập mặc định. Không thêm bước xác nhận, thay đường tín hiệu, lịch sử hay quyền.
- Tham khảo sự phân biệt giữa gỡ mục và giữ tệp ở [Sweep v1.3.1](https://github.com/Lunarion31/Sweep/blob/v1.3.1/README.md#highlights) (GPL-3.0) chỉ ở mức ý tưởng. Không sao chép mã, hình thức hay thao tác giữ nút.
- Luồng đối chiếu dùng Guitar/Piano tổng hợp, giao diện NSH 0.10 Web/Linux và cầu nối thật. Chưa kiểm macOS native, VoiceOver hay phát trên thiết bị thật.

## 20/12/2026 · 0.1.95, lý do nút đọc dạng sóng nguồn bị tắt
- Ngay cạnh nút trong Dòng thời gian, ghi rõ kênh đang tắt tiếng hay không thuộc nhóm Solo. Lời nhắc cho clip ngoài bản phối, đang đọc và lỗi đọc vẫn riêng. Không đổi điều kiện hoặc tự đọc nguồn, cache, quyền truy cập hay âm thanh.
- Tham khảo cách tách hiển thị dạng sóng khỏi tín hiệu của [Ardour 8.12](https://github.com/Ardour/ardour/blob/8.12/gtk2_ardour/audio_region_view.cc#L1349-L1365) (GPL-2.0-or-later) ở mức khái niệm; không sao chép mã hay thay định tuyến.
- So luồng Dòng thời gian với WAV tổng hợp qua NSH 0.10 Web/Linux, giữ tệp gốc và bản WAV đã xuất. Chưa kiểm macOS native, VoiceOver hay phát trên thiết bị thật.

## 21/12/2026 · 0.1.96, giữ các dạng sóng khi clip khác không đọc được
- Lần đọc không có kết quả, ví dụ clip dài hơn 40 giây, không thay dạng sóng đã xác minh của các clip khác. Cảnh báo vẫn thuộc clip vừa yêu cầu; đổi nguồn hoặc bản nghe thử vẫn loại dữ liệu cũ.
- Đối chiếu trên NSH 0.10 Web/Linux bằng hai clip ngắn và một clip dài hơn giới hạn đúng một mẫu. Giữ giới hạn, tệp nguồn, bản WAV đã xuất, quyền và xử lý âm thanh; chưa kiểm macOS native hay phát trên thiết bị.

## 22/12/2026 · 0.1.97, phân biệt WAV im lặng số với kết quả chưa xác minh
- Chỉ sau khi đo đúng bản xuất hiện hành, ghi riêng WAV toàn mẫu 0, không có LUFS hay true peak hữu hạn. WAV rất nhỏ nhưng vẫn có tín hiệu tiếp tục hiển thị số đo riêng hoặc “Chưa xác minh”. Không đổi phép đo, quy trình xuất, quyền hay PCM.
- [FFmpeg n7.1.6](https://github.com/FFmpeg/FFmpeg/blob/n7.1.6/libavfilter/f_ebur128.c#L46-L49) (LGPL-2.1-or-later cho phần lõi) phân biệt ngưỡng tuyệt đối của độ lớn với mức đỉnh mẫu. Đối chiếu trên NSH 0.10 Web/Linux ba trường hợp có tín hiệu, toàn số 0 và có tín hiệu dưới ngưỡng. Chưa kiểm macOS native, VoiceOver hay phát trên thiết bị.

## 23/12/2026 · 0.1.98, nhắc Solo trước khi xuất WAV toàn bài
- Khi dự án đã xác nhận có Solo, ghi **WAV giữ Solo** cạnh **Xuất WAV** và đưa cùng thông tin vào tên trợ năng của nút, ở cả ba màn có thao tác. Kênh Solo đã Tắt tiếng vẫn không góp tín hiệu. Không thêm bước xác nhận, đổi trạng thái, quyền, cách xuất WAV hay câu nhắc khi xuất đoạn.
- Tham khảo [Ardour: Muting and Soloing](https://manual.ardour.org/mixing/muting-and-soloing/) và [Ardour 8.12](https://github.com/Ardour/ardour/blob/8.12/gtk2_ardour/ardour_ui.cc) (GPL-2.0-or-later) về việc làm rõ Solo trên bản phối khác với chỉ nghe kiểm tra. Không sao chép mã hoặc thay cơ chế nghe của Stillmix.
- Đối chiếu NSH 0.10 Web/Linux ở 1024 × 660 và 1440 × 900 với Guitar/Piano tổng hợp. Kiểm chờ xác nhận, Solo, Tắt tiếng cùng Solo và Hoàn tác; đối chiếu WAV từng byte và giữ bản xuất cũ. Chưa kiểm macOS native, VoiceOver hay thiết bị phát.


## 24/12/2026 · 0.1.99, lưu mốc Cắt clip bằng Enter
- Enter ở ô Từ hoặc Đến dùng cùng thao tác với nút Lưu. Cặp mốc vẫn được lưu cùng nhau; không gửi lệnh với nháp lỗi, chưa đổi, đã cũ hay khi đang chờ lưu. Không đổi định dạng mốc, DSP hoặc quyền MCP.
- Tham khảo [Editing Clocks của Ardour](https://manual.ardour.org/introducing-ardour/basic-gui-operations/editing-clocks/) và [giấy phép tag 8.12](https://github.com/Ardour/ardour/blob/8.12/COPYING) (GPL-2.0-or-later) về Enter để xác nhận số nhập. Không sao chép mã, không dùng Tab để lưu hay Esc để hủy.
- Ca đối chiếu NSH 0.10 Web/Linux dùng WAV stereo PCM24 có dấu. Khi giữ nguyên cặp mốc, file từ Enter và từ nút Lưu khớp từng byte; nguồn và bản xuất trước đó không đổi. Chưa kiểm macOS native, VoiceOver hoặc thiết bị phát.


## 24/12/2026 · 0.1.100, nhắc vang stereo khi pan hết một bên
- Khi kênh đã xác nhận pan hết trái hoặc phải và Độ vang khác 0, bảng chỉnh nêu khả năng phần vang xuất hiện bên còn lại và cách đưa Độ vang về 0% nếu cần tín hiệu của riêng kênh chỉ ở một bên. Tắt tiếng/Solo, thanh điều khiển, định tuyến, cách xử lý DSP, quyền và giới hạn thời lượng không đổi.
- Tham khảo [Aux Sends của Ardour](https://manual.ardour.org/signal-routing/aux-sends/) và [giấy phép tag 8.12](https://github.com/Ardour/ardour/blob/8.12/COPYING) (GPL-2.0-or-later) về gửi tín hiệu tới hiệu ứng chung sau fader. Stillmix dùng đường vang stereo riêng đã có, không sao chép mã hoặc thêm bus, plugin hay tham số.
- Đối chiếu NSH 0.10 Web/Linux với xung PCM có dấu qua ranh giới khối: đầu ra khô không có tín hiệu bên phải, vang có thể đến bên phải sau đoạn WAV khô; khi đổi duy nhất Độ vang, WAV tương ứng giữa hai bản app trùng từng byte. Tắt vang khôi phục WAV khô. Giữ tệp nguồn và các bản xuất trước đó. Chưa thử macOS native, VoiceOver hay thiết bị phát.


## 24/12/2026 · 0.1.101, gỡ riêng kênh cùng liên kết một tệp WAV
- Dự án hiện có có thể chứa nhiều ID kênh cùng liên kết một WAV. Trước đây Nguồn WAV chỉ cho gỡ kênh đầu khi tệp còn trong danh sách. Nay nhóm một tên tệp và các hàng gỡ riêng theo số, tên và ID kênh, kể cả trùng tên. Nút không tự chuyển sang kênh khác sau đồng bộ; nếu chỉ còn một kênh, trở về hàng đơn như trước. Giữ cảnh báo mất chỉnh sửa và không hoàn tác gỡ kênh. Không xóa hoặc sao chép WAV, không thay điều kiện nhập, chọn nhiều, DSP hay MCP.
- Tham khảo [Working With Regions của Ardour](https://manual.ardour.org/working-with-regions/) và [giấy phép tag 8.12](https://github.com/Ardour/ardour/blob/8.12/COPYING) (GPL-2.0-or-later) về phân biệt tham chiếu biên tập và tệp media. Stillmix vẫn dùng kênh WAV đã có, không sao chép mã hay thêm chức năng nhân bản/region mới.
- Đối chiếu NSH 0.10 Web/Linux: hai ID cùng WAV, khác vị trí và pan, gỡ đích qua service bản cũ và bàn phím bản mới cho WAV tương ứng trùng từng byte, giữ WAV nguồn và master cũ. Kiểm nhóm, xung đột revision và hàng đơn, ở 1024 × 660/1440 × 900. Chưa thử macOS native, VoiceOver hoặc thiết bị phát.

## 24/12/2026 · 0.1.102, nhập tempo trực tiếp
- Bấm số BPM trên thanh phát, nhập số nguyên 60–200 rồi Enter hoặc Lưu. Một lượt lưu thay cho nhiều lần +/−, một lần Hoàn tác trở về tempo ngay trước. Chặn nháp lỗi, cũ, bận; không tự lưu khi Tab. Nhắc WAV giữ mốc giây, không kéo giãn; vẫn giữ lưới, cách tạo Synth, định tuyến, DSP, nhập số ô nhịp và quyền hiện hành.
- Tham khảo [Tempo của Ardour](https://manual.ardour.org/ardours-interface/rulers-and-markers/tempo/) và [tempo_dialog.cc của Ardour 8.12](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/tempo_dialog.cc#L98-L108) ([GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING)) về nhập số BPM. Stillmix chỉ có một tempo nguyên toàn bài, không sao chép mã, thêm tempo map hay kéo giãn WAV.
- Đối chiếu NSH 0.10 Web/Linux ở 1024 × 660/1440 × 900: 96→137 BPM, bản cũ 41 lần lưu, bản mới một lần; ba Enter lặp trong lúc chờ không tạo lệnh. Hoàn tác/Làm lại một lần trả đúng tempo và WAV tương ứng. Hai WAV mono tổng hợp có mẫu dương/âm ở mốc tuyệt đối, master ở 96/137 BPM có đúng 120.000/84.088 mẫu stereo PCM24/48 kHz mỗi kênh; preview/export và bản cũ/mới trùng byte ở từng tempo, sai số tham chiếu tối đa 1 LSB. Giữ WAV nguồn, thông số kênh và master cũ. Chưa kiểm macOS native, VoiceOver hoặc thiết bị phát.

## 24/12/2026 · 0.1.103, dịch mốc clip từng mẫu
- Trong Vị trí của kênh WAV, hai nút −1/+1 mẫu và số mẫu tuyệt đối trên đồng hồ bản phối 48 kHz bổ sung cho ±10 ms, 0 s và thanh vị trí. Lưu đúng một mẫu bằng lệnh vị trí hiện có, không bám phách, không phụ thuộc phóng hay sample rate nguồn; không vượt cuối bài hoặc trước 0. Mốc ngoài bài có sẵn vẫn dịch sớm. Một lần Hoàn tác/Làm lại giữ đúng ID kênh và thông số khác.
- Tham khảo [Nudge Controls của Ardour](https://manual.ardour.org/ardours-interface/the-nudge-controls/) và [Ardour 8.12 editor_actions.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/editor_actions.cc#L282-L290) ([GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING)): chỉ khái niệm dịch mốc một lượng cố định, không sao chép mã, thêm cơ chế điều hướng hoặc thay DSP.
- Đối chiếu NSH 0.10 Web/Linux ở 1024 × 660/1440 × 900, 137 BPM, hai WAV mono tổng hợp trùng tên, có mẫu dương/âm. Dịch kênh thứ nhất 8191→8192 qua biên khối, kênh hai 84086→84087 còn đúng một mẫu trong bài (84088 mẫu stereo PCM24/48 kHz). Ba Enter thêm lúc giữ xác nhận không tạo lệnh; đổi kênh khi chờ không đổi đích. Hoàn tác/Làm lại trả WAV tương ứng từng byte; cùng mốc với bản cũ qua lệnh vị trí đã có cho kết quả đúng từng byte, sai số tham chiếu tối đa 1 LSB. Giữ thông số khác, WAV nguồn, master cũ; bản nghe thử cũ hết hiệu lực như các chỉnh vị trí khác. Chưa kiểm macOS native, VoiceOver hay thiết bị phát.

## 24/12/2026 · 0.1.104, đổi tên hiển thị kênh
- Nút bút chì ở đầu bảng chỉnh đổi tên hiển thị WAV/Synth (1–96 ký tự in được, chấp nhận tên trùng), Enter/Lưu một lần có Hoàn tác/Làm lại; giữ ID, tệp và thông số kênh. Hủy nháp khi đổi kênh hoặc đổi màn hình chỉnh; nháp cũ/bận/không hợp lệ không gửi lệnh.
- Chỉ cho phép trường name đứng riêng trong yêu cầu mix đã xác thực của ứng dụng, không thêm quyền, schema hay công cụ MCP. Sau đổi revision, bản nghe thử/bản xuất hiện hành mất xác nhận như các chỉnh sửa khác; master đã xuất và tệp nguồn không đổi. Không thay DSP.
- Tham khảo [Audio/MIDI Mixer Strips của Ardour](https://manual.ardour.org/ardours-interface/audio-midi-mixer-strips/) và [Ardour 8.12 mixer_strip.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/mixer_strip.cc#L1089-L1090) ([GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING)) ở mức khái niệm tên chung giữa Mixer/Editor; Stillmix vẫn cho trùng tên và giữ ID, không sao chép mã.
- Đối chiếu NSH 0.10 Web/Linux ở 1024 × 660/1440 × 900: hai kênh Jazz tổng hợp, đổi đúng ID thứ hai thành Đàn đệm 🎸 qua một Enter; 3 Enter khi xác nhận bị giữ không tạo lệnh, đổi chọn không đổi đích đã gửi. Hủy/Tab/nháp không hợp lệ hoặc rời màn không ghi. Hoàn tác/Làm lại đúng tên, cả Dòng thời gian và Bàn mix đồng nhất. Cùng nguồn và thông số, hai dự án bản cũ có tên khác nhau và bản mới trước/sau/Hoàn tác/Làm lại đều cho WAV stereo PCM24/48 kHz đúng 96.000 mẫu mỗi kênh, trùng từng byte, tham chiếu mẫu có dấu tối đa 1 LSB. Tệp nguồn/master cũ nguyên vẹn; tên không đổi không thu hồi xác nhận. Kiểm HTTP thiếu/sai token, origin/host sai, trường lạ, tên master/tên không hợp lệ, MCP ở mọi nhóm quyền đều không sửa được tên. Chưa kiểm macOS native, VoiceOver hay thiết bị phát.


## 24/12/2026 · 0.1.105, xuất đoạn bản phối theo mẫu
- Từ Bản xuất chọn **Xuất theo mẫu**; nhập hai mốc nguyên tuyệt đối trên đồng hồ 48 kHz, khoảng [từ, đến) và số mẫu mỗi kênh chính xác, thời gian giây xấp xỉ. Đoạn tối thiểu một mẫu, cho đến đúng cuối bài; toàn bài vẫn dùng Xuất WAV. Không tự xuất khi nhập, không phụ thuộc phóng, Bám phách hoặc kênh chọn. Nháp gắn bản nghe thử/revision, đổi bản nghe thử, form hoặc màn thì xóa. Dùng API xuất đoạn hiện có, giữ Tắt tiếng/Solo, quyền, engine, WAV gốc và số đo/master đã xuất.
- Tham khảo [Export Dialog / Time Span của Ardour](https://manual.ardour.org/exporting/export-dialog/#time-span) và [Ardour 8.12 export_timespan.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/libs/ardour/export_timespan.cc#L45-L49) ([GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING)) về phạm vi xuất độc lập với định tuyến. Stillmix chỉ thêm nhập hai mốc cho bản nghe thử đã dựng; không sao chép mã, xuất nhiều vùng, bus hoặc thêm định dạng.
- Đối chiếu NSH 0.10 Web/Linux 1024 × 660/1440 × 900 với WAV xung có dấu tổng hợp, hai kênh Solo trái/phải và kênh không Solo bị loại. 137 BPM hai ô nhịp, 168.175 mẫu/kênh; kiểm [0,1), [8191,8194), [84087,84090), [168174,168175) và ô 2 [84088,168175). Bản cũ xuất đoạn theo API hiện có, bản mới qua nhập mốc; WAV đúng từng byte, mẫu có dấu sai tối đa 1 LSB, ngoài xung bằng 0. Kiểm nháp lỗi không ghi, click thêm khi giữ phản hồi không ghi thêm, bản nghe thử bị thay cùng revision làm yêu cầu cũ bị từ chối 409 và không gửi lại. Giữ master/số đo cũng như các đoạn đã xuất. Chưa kiểm macOS native, VoiceOver hoặc thiết bị phát.


## 24/12/2026 · 0.1.106, giảm phép cộng đuôi đệm của WAV có gửi vang
- Mở rộng tối ưu 0.1.51 tới kênh WAV EQ phẳng có send khác 0. Chỉ thay việc bỏ khối đệm hoàn toàn sau mẫu cuối; khối giao mép, cắt/mờ/đổi tần số, EQ có lịch sử, kiểm hủy, độ dài tệp và Room stereo chung giữ nguyên. Gửi vào Room bằng 0 khi kênh EQ phẳng hết mẫu; Room vẫn chạy tới hết bản phối và giữ feedback, không cắt đuôi vang. Không đổi tham số, DSP, đường xuất, quyền hoặc MCP.
- Tham khảo khái niệm xử lý trạng thái echo sau EOF ở [FFmpeg n7.1.6 af_aecho.c](https://github.com/FFmpeg/FFmpeg/blob/n7.1.6/libavfilter/af_aecho.c#L219-L260) (header LGPL-2.1-or-later, [giấy phép](https://github.com/FFmpeg/FFmpeg/blob/n7.1.6/COPYING.LGPLv2.1)). Stillmix chạy Room riêng qua toàn thời lượng bài; không sao chép mã, thêm FFmpeg cho mix hoặc thay thuật toán.
- Trên Linux cùng nguồn tổng hợp có dấu, 8 cặp chạy A/B xen kẽ riêng tiến trình (stdlib, 16 WAV ngắn EQ phẳng đều có send, bản phối 8 giây): trung vị CPU dựng offline 969,49→225,15 ms, thời gian 973,43→229,07 ms; số khối kênh phải cộng 716→16, Room vẫn chạy đủ. 4 cặp khác có 44,1/48/96 kHz, EQ, trim/fade, kênh dài và Nén nhẹ: CPU 637,12→365,99 ms; 332→81 khối kênh. Hai đối chứng khô ngắn và có send phủ kín không đổi số khối. Các kết quả đo này chỉ cho fixture lab, không suy đến Mac, độ trễ phát hoặc mọi dự án. WAV và báo cáo/96 đỉnh khớp từng byte.
- Đối chiếu NSH 0.10 Web/Linux, hai kênh Jazz có dữ liệu kiểm thử, một kênh tắt tiếng; kênh chọn hard-pan trái có mẫu cuối ngay ranh 8192, chỉnh send 49→50%, Hoàn tác/Làm lại. Kiểm các lần vang đầu độc lập ở cả hai bên sau EOF, sai số signed tối đa 1 LSB, phòng vang vẫn còn tín hiệu ở khối sau. Hai bản cùng tham số cho WAV stereo PCM24/48 kHz trùng từng byte. Thêm đối chiếu 16 WAV khác rate/trim/fade/EQ/Nén nhẹ; giữ nguồn, báo cáo và master cũ. Chưa kiểm macOS native, VoiceOver hoặc thiết bị phát.

## 25/12/2026 · 0.1.107, giảm phép FIR trên đoạn đúng bằng 0 bên trong nguồn WAV
- Đường thư viện chuẩn của 44,1/96 kHz kiểm từng kênh sau khi đã đọc mẫu và ghép phần nhìn trước/phần chồng FIR. Chỉ bỏ tích chập khi toàn vùng đệm của kênh đúng bằng 0; không suy từ âm lượng, không bỏ đọc dữ liệu hay ngưỡng gần 0. Giữ phép tính tuyệt đối theo pha nguyên, dấu mẫu, 209 hệ số, độ dài, cắt/mờ, EQ, Room, Nén nhẹ, dither, kiểm hủy và lỗi đọc. Nếu NumPy tùy chọn lỗi giữa hai kênh, xóa kết quả dở để nhánh chuẩn không giữ lại giá trị sai của kênh im lặng. Không đổi đường 48 kHz, DSP, quyền hay MCP.
- Tham khảo khái niệm FIR pha hữu tỉ và trạng thái đệm của [FFmpeg n7.1.6 resample.c](https://github.com/FFmpeg/FFmpeg/blob/n7.1.6/libswresample/resample.c) (LGPL-2.1-or-later, [giấy phép](https://github.com/FFmpeg/FFmpeg/blob/n7.1.6/COPYING.LGPLv2.1)); Stillmix giữ nguyên hệ số, phần chồng và tọa độ riêng, không dùng mã/resampler FFmpeg hay thêm thư viện. Kiểm đọc WAV 16/24/32 bit mono/stereo, trim cô lập, các mẫu trước/sau ranh FIR, kênh còn tín hiệu trong khi kênh đối diện đúng 0, nguồn toàn 0 vẫn đọc và nguồn thiếu dữ liệu vẫn báo lỗi. Kiểm fallback phải tính lại kết quả dở khi kênh phải báo lỗi.
- Cùng máy Linux/Python 3.12, thư viện chuẩn, nguồn số kiểm thử có đoạn 0 giữa các vùng có tín hiệu: profile 12 stem/4 giây có 44,1/48/96 kHz, EQ/trim/fade/send/Nén nhẹ và mute giảm số dot từ 2.303.715 xuống 294.912, vẫn đọc cùng 264 khối PCM. Sáu cặp mới luân phiên A/B và B/A, tiến trình mới: trung vị CPU dựng 18.271,58→5.304,85 ms (−70,97%), wall 18.446,18→5.348,32 ms, cả 6 cặp giảm CPU. Đối chứng 8 stem/2 giây có Solo và mute: 4 cặp CPU 1.462,05→823,32 ms; đoạn dài hơn 6 stem/12 giây: 2 cặp CPU 19.838,91→4.773,84 ms. WAV trùng từng byte, mọi trường báo cáo (96 đỉnh) trùng trên tất cả cặp. Nguồn không đổi.
- Đối chứng 4 stem đổi tần số đầy tín hiệu: 4 cặp CPU 3.468,49→3.501,04 ms (dấu biến thiên lẫn lộn), không khẳng định nhanh/chậm. Đối chứng 48 kHz vốn không gọi FIR (chặn gọi cả hai phiên bản vẫn dựng giống từng byte), số đo dao động; ngay A/A cùng mã cũng dao động rõ. Không quy dao động ngoài nhánh thay đổi cho tối ưu, không cam kết tốc độ mọi dự án. Chỉ đo dựng offline trên fixture, chưa kiểm thời gian thực hay native macOS, VoiceOver hoặc thiết bị phát.
- Kiểm NSH 0.10 Web/Linux qua cầu nối thật: hai phiên bản cùng dữ liệu 12 stem dựng thử→master→đoạn [8177,13201), Solo đúng kênh một lần, bỏ receipt cũ rồi dựng/xuất lại và lấy đoạn 20 mẫu. Hai nguồn xung số có dấu ở 44,1/96 kHz qua cắt, fade và biên khối 8191/8192; oracle FIR theo tọa độ tuyệt đối và PCM stereo 48 kHz/24 bit độc lập lệch tối đa 1 LSB, các mẫu ngoài support đúng 0. Chín bản WAV/bản xem thử mỗi phiên bản và JSON báo cáo chuẩn hóa trùng từng byte, nguồn và các master/đoạn cũ giữ nguyên. Cảnh báo đuôi clip và Solo không đổi. Không tự dựng, không thêm quyền.

## 25/12/2026 · 0.1.108, trạng thái dựng chưa xác minh khi mất kết nối
- Sau khi mất trạng thái từ cầu nối, Bàn mix trước đây vẫn vẽ waveform, hiện đỉnh mẫu và lời mời tua r8 trong khi Master đã bỏ số đo và Phát bị khóa. Chỉ ẩn cách trình bày kết quả dựng/bản nghe thử chưa xác minh; giữ thiết lập và dữ liệu trạng thái trước đó để kiểm tra lại. Dòng thời gian và Bàn mix ghi chờ Đồng bộ. Bản xuất không hiện số đo dựng cũ khi chưa xác minh. Một lần đọc trạng thái hợp lệ có thể hiện lại kết quả đúng phiên; không tự tạo bản dựng, phát hay ghi. Không đổi engine, đường dẫn, xác thực, quyền MCP hoặc cách tính PCM.
- Tham khảo [quản lý snapshot/history của Ardour 8.12](https://github.com/Ardour/ardour/blob/8.12/libs/ardour/session_state.cc) ([GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING)) ở mức khái niệm: lưu thiết lập và quản lý lịch sử là hai phạm vi tách riêng. Stillmix không kế thừa chứng nhận WAV hoặc lịch sử Hoàn tác của phiên đã đóng. Không sao chép mã hay thêm phụ thuộc.
- Kiểm NSH 0.10 Web/Linux với WAV tổng hợp có dấu, mất trạng thái, cùng phiên Đồng bộ lại, đóng cầu nối và mở lại đúng dự án với nguồn đã thay trong khi đóng; các WAV cũ giữ nguyên, phiên mới chỉ hiện kết quả sau thao tác rõ ràng. Chưa kiểm native macOS, VoiceOver hoặc thiết bị phát.

## 25/12/2026 · 0.1.109, giải thích mono pan và stereo balance
- Gần thanh Trái / phải của WAV, thêm lời giải thích ngắn trên Web; giữ không gian cuộn của bảng chỉnh để không che các nút cắt/đặt lại. Lời giải thích chung: mono phân bổ âm giữa L/R, stereo chỉ giảm phía đối diện, không chuyển âm sang kênh kia. Không suy số kênh của nguồn đang chọn, không tự đọc nguồn, không thay phép pan, gửi vang, mute/solo, bộ trộn hoặc quyền. Nguồn stereo có đoạn chỉ chứa âm ở trái sẽ có đúng 0 mẫu tại đoạn đó khi balance hết phải dù kênh vẫn đang hoạt động.
- Tham khảo [Stereo Balance của Ardour 8.12](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/libs/panners/stereobalance/panner_balance.cc#L123-L170) và [Mono to Stereo Panner](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/libs/panners/1in2out/panner_1in2out.cc#L94-L116) ([GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING)) ở mức khái niệm hai phép phân bổ khác nhau. Ardour balance giảm tuyến tính, Stillmix giữ cosine balance và equal-power mono như trước, không sao chép mã hoặc thêm thư viện.
- Kiểm NSH 0.10 Web/Linux 1024 × 660/1440 × 900 với bốn WAV tổng hợp có dấu ở 48 kHz, ba tên trùng nhau, nguồn stereo bất đối xứng và mono. Bản phối 96.000 mẫu mỗi kênh PCM24: thay balance, pan, gain, nhiều Solo, một Solo bị Tắt tiếng, Hoàn tác/Làm lại; lấy đoạn mẫu [8191,8195) ở nhiều lần dựng và [8590,8712) toàn mẫu 0 khi chỉ Solo nguồn stereo cân hết phải. Kiểm các giá trị có dấu với công thức độc lập, giữ mẫu 0, tệp nguồn và các master/đoạn cũ, không tự ghi hoặc dựng. Phạm vi kiểm Linux Web, chưa kiểm native macOS, VoiceOver hoặc thiết bị phát.

## 25/12/2026 · 0.1.110, xác minh đoạn WAV khi mất hoặc chậm phản hồi
- Khi xuất đoạn tiếp theo đang chờ hoặc mất phản hồi, không hiện đường dẫn của đoạn trước như kết quả vừa yêu cầu. Nếu lần đọc trạng thái xác nhận đoạn trước vẫn đúng, ghi rõ đã xác minh trước; không nhận đoạn mới chỉ vì trùng mốc, không tự gửi lại POST hay tự dựng. Khi chưa xác nhận lần xuất mới, nhắc kiểm tra Exports/ trước khi xuất lại cả sau Đồng bộ. Phản hồi từ chối rõ ràng vẫn hiện lỗi tương ứng. Không xóa tệp, thay quyền, bộ trộn, bản nghe thử hay số đo master.
- Tham khảo [Ardour 8.12 Export Dialog](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/export_dialog.cc#L405-L430) và [ExportStatus](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/libs/ardour/ardour/export_status.h#L46-L58) ([GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING)) về tách trạng thái đang chạy, hủy và kết quả. Stillmix dùng cầu nối local và chứng nhận riêng từng đoạn; không sao chép mã hay thêm phụ thuộc.
- Kiểm thực tế NSH 0.10 Web/Linux với WAV tổng hợp có dấu ở 48 kHz, 137 BPM: đoạn đầu, đoạn qua ranh khối đọc 128 KiB (đoạn [21844,21849)), mất phản hồi sau khi đã lưu thật, yêu cầu chặn trước dịch vụ, phản hồi chậm tới sau công bố, xung đột 409 khi worker khác đang xử lý và lần xuất chủ động tiếp theo. Kiểm PCM24 từng mẫu, tệp đoạn/master cũ, số đo và nguồn giữ nguyên. Chỉ thử WAV theo hợp đồng hiện tại; chưa kiểm native macOS, VoiceOver hoặc thiết bị phát.


## 25/12/2026 · 0.1.111, đọc dạng sóng nguồn nhẹ hơn ở khối PCM im tuyệt đối
- Ở đường đọc sóng nguồn trước đổi tần số/gain/fade/hiệu ứng, chỉ sau khi đọc đầy đủ khối PCM số nguyên có dấu 16/24/32-bit, mọi byte bằng 0 có đỉnh đúng 0 nên không cần cấp phát các số nguyên và quét min/max. Khối bất kỳ byte khác 0 đi đúng đường cũ, không đoán từ độ im nghe được. Giữ khối 4.096 frame, giới hạn 40 giây/96 cột, biên cắt, kiểm đọc ngắn/hủy, nhận dạng nguồn, cache theo chứng nhận và quyền; không đổi bộ trộn, WAV, DSP hoặc tự quét.
- Tham khảo [Ardour 8.12, audiosource.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/libs/ardour/audiosource.cc#L816-L838) và [tính đỉnh theo đoạn](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/libs/ardour/audiosource.cc#L1050-L1060) ([GPL-2.0-or-later](https://github.com/Ardour/ardour/blob/8.12/COPYING)) ở mức khái niệm: đọc đủ phạm vi, kiểm dừng và tính đỉnh từng đoạn. Ardour quản lý tệp cache đỉnh, Stillmix vẫn đọc cục bộ theo yêu cầu với giới hạn và một hàng chứng nhận; không sao chép mã, tạo tệp cache hay thêm phụ thuộc.
- Linux/CPython 3.12, cùng nguồn số kiểm thử có dấu mono/stereo 44,1/48/96 kHz, PCM 16/24/32-bit; sáu đoạn đọc được có 96 cột mỗi đoạn, đoạn 40 giây + 1 mẫu bị từ chối trước đọc PCM. Đối chiếu độc lập tất cả 576 cột, 3.456 khối/67.948.564 byte, 1.267 khối toàn 0, 3.483 lần kiểm hủy mỗi phía, giữ nguyên nguồn và revision. Đo qua HTTP thật trong sáu cặp tiến trình luân phiên cho thấy CPU quét ba nguồn nhiều khối 0 giảm 61,9% (6/6), 60,5% (6/6) và 37,0% (5/6); mẫu dày 96 kHz/24-bit dao động lớn (+34,6% trung vị trong lượt này). Đo kiểm lại cùng tiến trình, phiên mới mỗi lần, 10 cặp A/B hoặc B/A xen 4 cặp A/A mỗi nguồn: CPU đường đọc nguồn ba nguồn nhiều khối 0 lần lượt 353,86→135,32 ms, 73,77→27,20 ms, 141,78→63,38 ms (10/10, 10/10, 9/10 giảm). Đối chứng dày 96 kHz/24-bit và 44,1 kHz/16-bit có tỷ lệ B/A từng cặp trung vị 0,983 và 1,004, dao động A/A rộng; đoạn ngắn trung vị 1,28 ms cả hai. Không khẳng định tăng tốc đầu vào dày, thời gian thực, toàn ứng dụng hay macOS; đây chỉ là đo CPU đường đọc sóng nguồn trong các ca số kiểm thử trên Linux, lượng I/O không giảm.
- Kiểm thật NSH 0.10 Web/Linux: đọc chủ động các kênh tên trùng, giữ hàng trước khi quá giới hạn/lỗi đọc, kiểm mất một byte của khối, hủy giữa chừng, không tự đọc khi chọn kênh/cuộn/chuyển workspace. Kiểm bản nghe thử và master PCM24/48 kHz từ đoạn WAV ngắn đã cắt; hai bản giống nhau, số đo và nguồn cũ giữ nguyên, không ghi dự án khi đọc sóng. Chưa thử native macOS, VoiceOver hoặc thiết bị phát.


## 25/12/2026 · 0.1.112, phân biệt lỗi đích trước công bố và lỗi sau liên kết WAV đoạn
- Xuất đoạn dùng cùng hướng dẫn lỗi đích như xuất toàn bài, chỉ nếu lỗi hệ điều hành trước công bố chỉ rõ đích Exports/ (quyền ghi, dung lượng, xung đột tạo thư mục đã biết). Lỗi nguồn hoặc vị trí chưa rõ không bị gán thành lỗi đích; không hiển thị đường dẫn riêng. Giữ cách xác minh bản nghe thử và quyền MCP. Khi lỗi đọc/chứng nhận chính và lỗi dọn tạm cùng xảy ra, giữ lỗi chính; lỗi dọn tạm độc lập vẫn được báo. Sau khi liên kết tệp WAV mới thành công, nếu xác minh hoặc dọn tạm làm kết quả không chắc chắn, nhắc kiểm tra Exports/ trước khi xuất lại, không nhận chứng nhận mới, ghi đè, xóa tệp đã công bố hay tự gửi lại. Không đổi số mẫu, cách sao chép, khóa, điểm liên kết, quyền ghi, điều kiện dọn hoặc bộ trộn.
- Tham khảo [FFmpeg n7.1.6, file.c](https://github.com/FFmpeg/FFmpeg/blob/bfc1195a2bc9b3d88cd4d1fddfb23193a6ef08ee/libavformat/file.c#L152-L159) và [file_move](https://github.com/FFmpeg/FFmpeg/blob/bfc1195a2bc9b3d88cd4d1fddfb23193a6ef08ee/libavformat/file.c#L270-L280) (LGPL-2.1-or-later theo đầu tệp) ở mức khái niệm giữ lỗi hệ điều hành riêng cho thao tác ghi/chuyển tệp. Stillmix dùng liên kết không ghi đè và chứng nhận riêng; không sao chép mã, chạy upstream, thêm phụ thuộc hoặc thay hành vi công bố.
- Kiểm NSH 0.10 Web/Linux 1024 × 660 và 1440 × 900 với PCM số kiểm thử có dấu ở 48 kHz: từ chối quyền ghi Exports/ thực, lỗi thiếu dung lượng mô phỏng sau khi ghi thật 51 byte vào tệp tạm, từ chối liên kết thật sau xác minh tệp tạm đầy đủ, trùng tên không ghi đè, lỗi I/O chưa rõ vị trí và lần thử chủ động cùng revision. Sau khi liên kết thật rồi quyền dọn tạm bị từ chối, đoạn WAV hoàn chỉnh vẫn còn nhưng không có chứng nhận mới; không tự thử lại. Kiểm riêng chứng nhận bản nghe thử không khớp trước liên kết cùng lỗi dọn tạm, giữ hướng dẫn dựng lại, thu hồi bản nghe thử đó thay vì gán lỗi đích, giữ master/số đo. Chỉ trong fixture kiểm thử, khôi phục quyền thư mục tạm sở hữu và gỡ liên kết tạm đã xác thực sau khi ghi bằng chứng; không ngầm làm việc này trong ứng dụng. Đối chiếu PCM24/48 kHz từng mẫu, báo cáo đỉnh, tệp nguồn/master, đoạn cũ và không có tệp công bố dở. Chưa kiểm native macOS, VoiceOver hoặc thiết bị phát.

## 25/12/2026 · 0.1.113, EQ một dải khi dựng offline
- Trong mỗi lần dựng, tạo EQ với mức dải thấp/cao cố định. Khi đúng một hệ số bằng 0 (dải đó không thay đổi tín hiệu), chỉ tính mẫu và lịch sử của dải còn tác động. Giữ thứ tự phép tính của dải hoạt động, xử lý đuôi sau WAV, cả hai kênh, cắt/mờ, Room, nén, mức bảo vệ đỉnh, lượng tử hóa và kiểm hủy. EQ phẳng thoát như cũ, hai dải khác 0 giữ vòng lặp cũ. Lịch sử dải không dùng không được tái sử dụng cho lần dựng sau hay chỉnh thời gian thực. Không đổi thao tác mix, WAV nguồn, quyền hoặc thêm thư viện.
- Tham khảo [FFmpeg n7.1.6, af_biquads.c](https://github.com/FFmpeg/FFmpeg/blob/bfc1195a2bc9b3d88cd4d1fddfb23193a6ef08ee/libavfilter/af_biquads.c#L1295-L1306) ([LGPL-2.1-or-later theo đầu tệp](https://github.com/FFmpeg/FFmpeg/blob/n7.1.6/COPYING.LGPLv2.1)): tách đường bỏ qua bộ lọc khỏi đường tính khi cấu hình không cần bộ lọc. Điều kiện bypass của FFmpeg liên quan tần số/độ rộng không hợp lệ; Stillmix chỉ bỏ trạng thái dải hệ số đúng 0 trong EQ song song cố định, không sao chép mã, chạy upstream, thêm phụ thuộc hay đổi thuật toán.
- Linux/CPython 3.12, cùng bốn stem PCM số nguyên có dấu (mono/stereo, 16/24/32-bit), 168.175 mẫu trên bản phối, thi hành 126 lần gọi EQ/1.009.050 mẫu đầu vào mỗi lượt. So CPU toàn lần dựng 8 cặp A/B luân phiên: trung vị 747,94→637,70 ms, tỷ lệ B/A từng cặp trung vị 0,853, 8/8 giảm. Lượt lặp 6 cặp khác dao động lớn (841,995→843,062 ms, tỷ lệ trung vị 0,947, 4/6 giảm, khoảng 0,614–1,710). Không kết luận tăng tốc toàn lần dựng. Đo tiếp CPU luồng riêng trong _Tone.apply khi thực sự dựng cùng dữ liệu, hai phía cùng bộ đếm: 10 cặp A/B hoặc B/A, trung vị 220,894→132,948 ms, tỷ lệ từng cặp trung vị 0,609 (giảm 39,1%), 10/10 giảm, khoảng 0,523–0,652; 4 cặp A/A 0,939–1,062. CPU toàn lượt dựng có gắn bộ đếm vẫn dao động (tỷ lệ cặp 0,565–1,292), không suy ra tốc độ toàn bộ. Với hai dải cùng hoạt động, CPU EQ đối chứng trung vị tỷ lệ 0,983; EQ phẳng dùng chưa tới 0,24 ms trung vị tổng đo, chi phí bộ đếm/dao động chi phối; không khẳng định nhanh hơn hay thay hành vi các đường cũ. Hai dải/flat kiểm lặp với A/A và đủ file WAV/báo cáo; phạm vi đo chỉ đường EQ offline của fixture dựng một dải, không phải phát trực tiếp, toàn ứng dụng, giảm I/O hoặc macOS.
- So từng byte WAV, báo cáo và số lần kiểm hủy của 208 lượt dựng đối chứng, gồm một dải, hai dải, phẳng, mono/stereo khác tần số, cắt/mờ và Room/nén, đuôi filter và bảo vệ đỉnh; giữ file nguồn và tất cả bản xuất kiểm thử trước. Kiểm trạng thái active shelf qua biên khối/zero có dấu, trạng thái dải bỏ không bị cập nhật, hủy không công bố. Đối chiếu NSH 0.10 Web/Linux trên cửa sổ 1024 × 660/1440 × 900: hai kênh cùng tên WAV mono/stereo có mốc, cắt và fade; đặt Âm trầm +0,5 dB đúng ID kênh một, Âm cao -0,5 dB đúng ID kênh hai, Hoàn tác từng lần. Năm cặp preview/master mỗi phía, PCM24/48 kHz có dấu và 96 đỉnh khớp giữa hai phiên bản, oracle độc lập tối đa 1 LSB, đuôi EQ vẫn còn đúng kênh, mốc trước clip toàn số 0, Undo khôi phục WAV từng byte, nguồn/master cũ không đổi, không tự lưu/dựng. Chưa kiểm native macOS, VoiceOver hoặc thiết bị phát, không dùng số kiểm thử để đánh giá chất lượng âm nhạc.


## 26/12/2026 · 0.1.114, không tính lịch sử vang chưa kích hoạt
- Room chỉ bỏ phép tra/cập nhật ba đường trễ của một khối aux toàn số 0, kể cả −0, khi chưa từng nhận mẫu gửi khác 0. Vẫn cộng +0 vào L/R như đường cũ để giữ biểu diễn signed zero, vẫn gọi Room và tăng đồng hồ đủ số mẫu, giữ kiểm hủy. Khối đầu có bất kỳ mẫu khác 0 chạy toàn bộ như cũ, kể cả số cực nhỏ; mọi khối sau đó vẫn xử lý feedback đến hết bản phối, không suy từ ngưỡng im lặng, không cắt đuôi vang. Không đổi DSP, nguồn, quyền hay giao diện.
- Tham khảo [FFmpeg n7.1.6, af_aecho.c](https://github.com/FFmpeg/FFmpeg/blob/bfc1195a2bc9b3d88cd4d1fddfb23193a6ef08ee/libavfilter/af_aecho.c#L174-L196) ([LGPL-2.1-or-later theo đầu tệp](https://github.com/FFmpeg/FFmpeg/blob/n7.1.6/COPYING.LGPLv2.1)): giữ vị trí vòng đệm khi xử lý mẫu trễ. FFmpeg dùng nhiều tap trên lịch sử đầu vào; Stillmix dùng ba đường feedback riêng với đồng hồ tuyệt đối, chỉ bỏ tính khi lịch sử chưa kích hoạt và aux toàn 0. Không sao chép mã, chạy upstream hoặc thêm phụ thuộc.
- Linux/CPython 3.12, cùng dữ liệu số kiểm thử, CPU luồng trong _Room.apply khi thật sự dựng, hai phía cùng bộ đếm. Lượt đầu clip gửi vang vào muộn 2 cặp: tỷ lệ B/A trung vị 0,441, A/A 0,529; stereo đối pha 1 cặp 0,377; wet từ đầu 2 cặp 1,506, tải dao động nên cần kiểm tiếp. Lượt lặp: clip gửi vang vào muộn có 286.720/384.000 mẫu trước kích hoạt, 8 cặp luân phiên, CPU Room trung vị 273,648→142,445 ms; tỷ lệ B/A từng cặp trung vị 0,402 (giảm 59,8%), 8/8 giảm, khoảng 0,217–0,972, A/A 0,575–1,347. Stereo đối pha có aux đúng 0 trong 192.000/192.000 mẫu, 6 cặp, 140,748→44,073 ms, tỷ lệ trung vị 0,267, 6/6 giảm, khoảng 0,127–0,357, A/A 0,756–0,973. Đối chứng wet từ đầu có tỷ lệ trung vị 1,083, khoảng 0,364–2,773; A/A 0,745–0,872. Wet sớm rồi đuôi có nén: 3 cặp trung vị 0,716, khoảng 0,575–0,975, A/A 0,838–1,586; vẫn giữ toàn bộ mẫu feedback, không nhận đó là lợi ích của tối ưu. Đường không Room vẫn không gọi Room.
- Kiểm lại trong cùng tiến trình, hai module chính xác với cùng các phụ thuộc, mỗi lần dựng Room mới: wet từ đầu 8 cặp trung vị 0,973, khoảng 0,611–1,122, 4/8 giảm, A/A trung vị 0,989, khoảng 0,837–3,158; tỷ lệ CPU toàn lượt dựng từng cặp trung vị 1,008. Không quan sát chậm ổn định đáng kể ở đối chứng này, không khẳng định tăng tốc. Clip gửi muộn 4 cặp, 177,931→68,061 ms CPU Room, tỷ lệ trung vị 0,369 (giảm 63,1%), 4/4 giảm, khoảng 0,362–0,782, A/A 0,446–0,483. Tải máy vẫn dao động ngay cả A/A, CPU toàn lượt dựng có tỷ lệ rộng và trung vị thời gian tuyệt đối không nhất quán. Lợi ích đo chỉ cho CPU Room của hai fixture prefix offline, không suy ra tốc độ toàn app, toàn lượt dựng, phát trực tiếp, giảm I/O hoặc macOS.
- So WAV và báo cáo từng byte trên 134 lượt dựng hoàn tất (14 đầu, 84 lặp, 36 kiểm lại), số lần gọi Room/kiểm hủy và nguồn giữ nguyên; 2 lượt hủy không công bố. Oracle độc lập lưu lịch sử theo thời gian, đối chiếu trạng thái vòng đệm, signed zero, mẫu cực nhỏ, ranh khối, sample rate 44,1/48/96 kHz, mono/stereo, cắt/mờ, EQ/nén, wet đầu và các đoạn sau kích hoạt. Kiểm NSH 0.10 Web/Linux 1024 × 660/1440 × 900 qua cầu nối thật: hai WAV trùng tên, clip có send đặt muộn, lệnh 0 s rồi Hoàn tác; ba cặp WAV nghe thử/master mỗi phía trên mỗi kích thước, đối chiếu PCM24/48 kHz và oracle signed độc lập, các khối Room, tệp nguồn và các master cũ, không tự lưu/dựng. Chưa kiểm native macOS, VoiceOver hay thiết bị phát.


## 26/12/2026 · 0.1.115, giảm phép dò Nén nhẹ dưới chân knee
- Khi mức giảm đang bằng 0 và đỉnh của cửa sổ 5 ms trước đó/cửa sổ đang dở đều không vượt chân knee −17 dBFS, chỉ tính cực trị stereo (đã gồm gain Master) của từng phần cửa sổ còn lại. Nếu đỉnh phần đó cũng không vượt ngưỡng, cập nhật đúng previous/current/remaining theo số mẫu, giữ L/R từng bit (kể cả signed zero), không tính detector từng mẫu. Phần đầu có bất kỳ đỉnh vượt ngưỡng và phần sau của cùng khối chạy đúng thứ tự mẫu như trước; khi giảm gain hay lịch sử detector còn cần tính, không bỏ qua số học/đuôi nhả. Không đổi ngưỡng, tỷ lệ, đường cong, attack/release, không tự bù gain, không đổi giới hạn đỉnh, dither, hủy, quyền hay giao diện.
- Tham khảo khái niệm phát hiện âm lượng stereo và envelope liên tục trong [FFmpeg n7.1.6, af_sidechaincompress.c](https://github.com/FFmpeg/FFmpeg/blob/bfc1195a2bc9b3d88cd4d1fddfb23193a6ef08ee/libavfilter/af_sidechaincompress.c#L180-L211) ([LGPL-2.1-or-later theo đầu tệp](https://github.com/FFmpeg/FFmpeg/blob/n7.1.6/COPYING.LGPLv2.1)). FFmpeg có detector peak/RMS, link max/average và cách làm mượt riêng; Stillmix dùng cực trị liên kết của cửa sổ 240 mẫu trước và phần đang có, envelope theo dB. Chỉ học nguyên tắc giữ detector/đường tín hiệu, không sao chép mã, chạy upstream hoặc thêm phụ thuộc.
- Linux/CPython 3.12, dữ liệu số PCM chẩn đoán, cùng process, hai module đúng phiên bản và cùng phụ thuộc, mỗi lượt dựng mới. Lượt đầu quiet 2 cặp tỷ lệ B/A CPU luồng riêng MasterCompressor.apply trung vị 0,267, khoảng 0,241–0,292, A/A 1,162; dense 2 cặp 1,753 (0,748–2,758), A/A 0,888; transition 1 cặp 1,081, toàn lượt dựng đường bypass giống hệt vẫn có tỷ lệ 1,325. Giữ toàn bộ số liệu nhiễu.
- Lượt lặp ca stereo 384.000 mẫu dưới chân knee và Nén nhẹ bật: 8 cặp xen kẽ A/B và B/A, CPU trung vị tuyệt đối 107,720→39,553 ms; trung vị tỷ lệ từng cặp 0,377 (giảm 62,3%), 7/8 giảm, khoảng 0,177–1,305; A/A 4 cặp 0,832–1,020. CPU toàn lượt dựng trong lượt này rất dao động, trung vị tỷ lệ 1,374, khoảng 0,497–2,748, A/A 0,697–0,982. Dense 8 cặp 0,962 (0,751–1,322; A/A 1,006–1,673), toàn lượt 0,996 (0,650–1,156; A/A 0,845–1,229). Transition 4 cặp 0,822 (0,578–1,504; A/A 0,992–1,119); bypass không gọi compressor, toàn lượt 0,715 (0,463–0,967; A/A 1,027).
- Lượt kiểm lại quiet 4 cặp 121,666→49,926 ms, trung vị tỷ lệ 0,383 (giảm 61,7%), 4/4 giảm, khoảng 0,293–0,482; A/A 0,761–0,782; toàn lượt 0,913 (0,896–1,056; A/A 0,794–0,962). Dense 4 cặp 1,021 (0,544–1,104; A/A 1,033–1,040), toàn lượt 0,966 (0,582–0,991; A/A 1,010–1,040). Transition 2 cặp 0,614 (0,548–0,680; A/A 0,508), toàn lượt 0,812 (0,809–0,815; A/A 0,639); bypass 2 cặp toàn lượt 1,202 (1,030–1,374; A/A 0,531). Không quan sát chậm ổn định đáng kể ở đối chứng dense/toàn lượt đã lặp, không khẳng định tăng tốc dense, transition, toàn lượt dựng, toàn ứng dụng, phát trực tiếp hoặc macOS. Lợi ích đo chỉ cho CPU của riêng compressor ở fixture quiet offline khi bật Nén nhẹ.
- 118 lượt dựng thực (16 đầu, 66 lặp, 36 kiểm lại) đều đối chiếu WAV/PCM có dấu, báo cáo, hash trạng thái detector từng khối, số gọi/kiểm hủy và nguồn; 2 lượt hủy không công bố. Oracle lịch sử 240 mẫu độc lập kiểm chân knee, mẫu cực nhỏ/signed zero, cửa sổ dở/biên khối, chuyển tiếp, master gain, attack/release trở về 0, tệp 44,1/48/96 kHz, EQ/pan/fade/Room và hủy. Ca nghiệm thu Web qua NSH 0.10.0 tại 1024 × 660/1440 × 900: Bật Nén nhẹ khi bản nghe thử đang phát, chờ ngừng bản cũ, dựng rồi xuất rõ ràng, Hoàn tác/Làm lại và đối chiếu PCM từng mẫu cùng nguồn/master cũ; không tự phát/lưu/dựng. Chưa kiểm native macOS, VoiceOver hay phát qua thiết bị thật.


## 26/12/2026 · 0.1.116, nhập mốc bắt đầu WAV theo mẫu
- Số mẫu 48 kHz trong Vị trí trước đây chỉ đọc, thanh có bước 480 mẫu và nút ±1 mẫu. Chuyển số hiện có thành nút mở ô nhập, không chiếm thêm hàng khi đóng. Nhập trực tiếp mốc nguyên không âm đến mẫu cuối bài, không làm tròn/clamp mốc sai; chấp nhận đưa clip có mốc cũ ngoài bài vào trong bài. Lưu qua lệnh chỉnh đúng ID hiện có. Nháp có ID, scope, revision và mốc gốc; không lưu khi Tab, Hủy/Esc, dữ liệu sai/cũ, đổi kênh, mục hoặc màn chỉnh. Mỗi Enter/Lưu hợp lệ ghi một lần; khóa điều khiển đặt mốc lúc có nháp, giữ nudge/slider, không giành phím Escape ngoài tiêu điểm Input, bỏ binding khi mất focus hoặc đóng nháp. Không đổi engine/cắt/fade/tempo/quyền.
- Tham khảo [Ardour 8.12, audio_clock.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/audio_clock.cc#L395-L550) (GPL-2.0-or-later theo đầu tệp): đồng hồ DAW có trạng thái nhập riêng và chế độ mẫu tuyệt đối. Stillmix dùng duy nhất clock bản phối 48 kHz, giới hạn đích trong bài và một lượt ghi revision đã xác minh. Không sao chép mã, chạy upstream hay thêm phụ thuộc.
- Nghiệm thu Web/Linux NSH 0.10.0 ở 1024 × 660 và 1440 × 900: hai kênh WAV trùng tên, tempo 137, bài một ô 84.088 mẫu. Mốc gốc 12.347, nhập 41.713 (ngoài lưới 480), 84.087 (mẫu cuối), Hoàn tác/Làm lại, 0, rồi cứu mốc cũ 100.000 về 41.713. So WAV nghe thử/master từng byte, PCM24/48 kHz có dấu, dither, mốc đầu/cuối loại trừ đúng, đỉnh 96 cột; giữ các điểm cắt [1,12000), kênh còn lại, tệp nguồn và tất cả master kiểm thử cũ. Nhập sai, không đổi, chuyển kênh/mục/màn, Tab/Esc hoặc nháp cũ không ghi; giữ phản hồi bận không gửi thêm lệnh. Không tự dựng, phát hay xuất. Chưa kiểm native macOS, VoiceOver, IME thiết bị hoặc phát qua loa thật; không đo hiệu năng.


## 26/12/2026 · 0.1.117, nhập hai fade WAV theo mẫu
- Nút Nhập mẫu trong mục Fade mở hai độ dài yêu cầu nguyên 0–48000 trên đồng hồ 48 kHz, 0 là tắt. Lưu qua đúng lệnh mix cặp fade hiện có, một Hoàn tác/Làm lại. Giá trị gốc có ID, scope, revision; nháp sai/cũ/không đổi, Esc/Hủy, Tab và đổi kênh/mục/màn không tự ghi. Giữ hai thanh bước 48 mẫu và Tắt cả hai fade khi đóng nháp; chỉ biểu mẫu khi mở, không chạy lệnh trượt/reset song song. Không làm tròn hoặc tự thu nhỏ mốc đã lưu, phần fade thực áp dụng vẫn giới hạn theo clip sau trim và mép bài như trước; hai ramp chồng nhau vẫn nhân. Không đổi engine, service, MCP, quyền, nguồn hoặc các master cũ.
- Tham khảo [Ardour 8.12, audioregion.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/libs/ardour/audioregion.cc#L1523-L1570) (GPL-2.0-or-later theo đầu tệp): fade đầu/cuối có độ dài riêng theo mẫu. Ardour giới hạn theo region và tối thiểu 64 mẫu; Stillmix giữ phạm vi yêu cầu 0–48000 và giới hạn áp dụng riêng hiện có, không lấy chính sách hoặc mã của Ardour, không chạy upstream/thêm phụ thuộc.
- Web/Linux NSH 0.10.0, dữ liệu WAV số kiểm có dấu, hai kênh trùng tên, tempo 137, 84.088 mẫu/bài. Bản trước chỉ chỉnh bước 48 mẫu từ 0; ứng viên dùng 37/53 mẫu trên đoạn đã cắt 73 mẫu (hai ramp chồng), 48000/53 yêu cầu trên đoạn 23 mẫu (áp dụng 23/23), và 1/0. Đối chiếu từng mẫu PCM24 stereo/48 kHz theo oracle độc lập, đầu/cuối, vùng chồng và ngoài clip, giữ nguồn, mốc đặt/cắt, kênh khác và các master cũ. Kiểm Enter/Lưu, hủy/không đổi/sai/nháp cũ khi có revision ngoài, lần lưu bận và Hoàn tác/Làm lại. Đây không phải đánh giá bằng tai, tốc độ hay native macOS/VoiceOver.


## 26/12/2026 · 0.1.118, xuất đoạn bản phối theo khoảng clip WAV đã dựng
- Trước đây có xuất khung đang xem hoặc nhập hai mốc trong Bản xuất. Thêm khoảng mẫu nửa mở và lệnh Xuất đoạn bản phối ngay trong Vùng đã chọn của clip WAV khi báo cáo và chứng nhận preview hiện hành xác minh mốc đặt/cắt và số mẫu sau đổi tần số/crop cuối bài. Chỉ gọi lệnh SampleSpan hiện có trong phiên đúng revision/preview, kiểm đúng ID được chọn khi bấm. Clip Tắt tiếng vẫn có khoảng đặt: đoạn WAV giữ Tắt tiếng/Solo của **bản phối**, không phải stem riêng hay sao chép WAV nguồn. Không xuất từ nháp cắt chưa lưu, khoảng chưa xác minh/mâu thuẫn, không còn mẫu, ngoài bài hoặc cả bài. Khóa khi tác vụ bận; đổi kênh/phóng trong lúc chờ không đổi khoảng đã gửi, không tự xuất/dựng/lưu. Giữ nguồn/master/số đo/đoạn cũ, lịch sử, API, engine và quyền MCP.
- Tham khảo [Ardour 8.12, export_dialog.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/export_dialog.cc#L98-L117) và [Time Span/Channels](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/export_dialog.cc#L188-L203), GPL-2.0-or-later theo đầu tệp: chọn phạm vi thời gian độc lập với kênh. Stillmix chỉ lấy khoảng clip đã xác minh từ bản nghe thử đã phối, không thêm lựa chọn stem/route hoặc sao chép mã/chạy upstream/thêm phụ thuộc.
- Web/Linux NSH 0.10.0, 137 BPM, 84.088 mẫu/bài. Ca số PCM chẩn đoán có hai kênh trùng tên, A đã tắt tiếng nhưng khoảng [8191,8474) có B chồng; C 96 kHz nguồn toàn 0, bị giới hạn còn đúng mẫu 84087, D có dữ liệu có dấu ở cuối bài. So đoạn 283 mẫu và một mẫu với đúng lát preview PCM24 stereo/48 kHz và oracle độc lập. Giữ tác vụ đã nhận, đổi chọn/phóng, kiểm phím Enter giữ/lặp không gửi thêm; Solo B khiến đoạn C im lặng, Hoàn tác và dựng lại khôi phục WAV/đoạn từng byte. Nguồn/master cũ/receipt giữ nguyên, không gọi lệnh thay vì người dùng. Đây không phải kiểm native macOS, VoiceOver, phát thiết bị, tốc độ hay đánh giá bằng tai.


## 27/12/2026 · 0.1.119, nhập gain trực tiếp theo dB
- Bản trước chỉ có bước 0,5 dB của thanh gain. Nút dB ở đầu bảng chỉnh đúng kênh chọn mở một ô nhập gain từ −60 đến +12 dB, bước 0,1, nhận dấu phẩy/chấm và dấu âm/dương. Không làm tròn giá trị gốc mịn hơn khi mở, không chấp nhận mốc sai, không lưu mặc định. Hủy/Esc, Tab, đổi kênh/màn và nháp hết hiệu lực không ghi; kiểm đúng ID, scope, revision và gain gốc. Trong lúc chờ không gửi lặp, không đổi hành vi thanh gain/Undo, mốc đặt/cắt/fade, quyền, engine hoặc dịch vụ; cần dựng lại sau chỉnh xác nhận như trước.
- Tham khảo [Ardour 8.12, gain_meter.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/gain_meter.cc#L145-L149) và [gain_activated](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/gain_meter.cc#L528-L546), GPL-2.0-or-later theo đầu tệp: giá trị dB nhập trực tiếp bên cạnh fader. Stillmix giữ luật gain và phạm vi −60…+12 hiện có, từ chối giá trị ngoài giới hạn thay vì tự ép về biên. Không sao chép mã/chạy upstream/thêm phụ thuộc.
- Kiểm NSH 0.10.0 Web/Linux 1024 × 660 và 1440 × 900, hai WAV số chẩn đoán stereo 48 kHz có dấu, hai kênh trùng tên, −4 → −3,7 dB, bước fader cũ −3,5 dB, phủ hai biên −60/+12, Hoàn tác/Làm lại và giữ master cũ. So từng mẫu PCM24 và dither với phép tính độc lập, nguồn/kênh còn lại và bản nghe thử/master cũ không bị sửa. Không phải nghiệm thu nghe thiết bị, tốc độ, IME native, VoiceOver hay macOS.


## 27/12/2026 · 0.1.120, chép năm thiết lập mix giữa kênh
- Trong Bàn mix, trước danh sách kênh, Chép mix và Dán mix dùng một ảnh chụp nội bộ gồm năm giá trị gain dB, pan, EQ trầm/cao và độ vang. Hiện kênh nguồn/số/revision lúc chép và đích đang chọn; không theo thay đổi nguồn sau chép. Không dùng clipboard hệ thống, không tự ghi lúc chép, chặn cùng kênh hoặc cùng giá trị, kiểm số hữu hạn và phạm vi. Dán một lần qua mix hiện có đúng ID/revision đích, không thay M/S, tên, nguồn, vị trí/cắt/fade hoặc master cũ; lệnh đã gửi không đổi đích khi người dùng chọn kênh khác trong lúc bận, không gửi lặp. Một Hoàn tác/Làm lại; bỏ bản chép khi rời màn/mất kết nối, dự án đổi tên/quay revision, nội dung dự án đổi tại cùng revision hoặc danh tính nguồn không còn đúng. So nội dung dự án chuẩn thứ tự khóa khi có bản chép, giữ thứ tự kênh và dùng lại dấu nội dung của cùng snapshot bất biến; kiểm lại tính liên tục đồng bộ ngay khi bấm Dán, không chờ effect sau render bỏ bản chép. Không bỏ bản chép ở lần đọc chỉ đổi thứ tự khóa, trạng thái media/số đo cùng revision, không suy từ trạng thái cùng tên/revision tăng có danh tính nguồn không đổi là dự án khác. Giữ tiêu điểm các điều khiển hàng kênh và layout nhỏ; không thêm quyền MCP/API hay đổi DSP.
- Tham khảo [Ardour 8.12, processor_box.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/processor_box.cc#L3517-L3535) và [paste_processors](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/processor_box.cc#L3662-L3679), GPL-2.0-or-later theo đầu tệp: sao chép một tập thiết lập và dán rõ đích. Stillmix chỉ chụp năm số đã có, không tạo bộ xử lý/plugin, không sao chép mã, chạy upstream hay thêm phụ thuộc.
- Ca Web/Linux NSH 0.10.0 1024 × 660 và 1440 × 900, WAV số kiểm stereo48k có dấu, ba kênh trùng tên. A chép khô rồi chỉnh riêng A, B Solo dán bản chép cũ, C Tắt tiếng chép EQ/vang khác rồi dán B vẫn Solo/không Tắt tiếng, giữ mốc 9000, trim [17,199), fade7/13. Giữ lệnh dán khi bấm chọn kênh khác lúc chờ, Hoàn tác/Làm lại, so khô/ướt với cấu hình tham chiếu bản trước và phép tính PCM24/dither độc lập. Nguồn, master cũ, các giá trị ngoài phạm vi chép giữ nguyên. Không phải kiểm nghe thiết bị, native macOS, VoiceOver hoặc đo hiệu năng.


## 27/12/2026 · 0.1.121, phím tắt lịch sử mix
- Bản .120 có nút Hoàn tác/Làm lại nhưng Ctrl+Z trên thanh gain được chọn không gửi lệnh. Thêm điều khiển lịch sử dùng một bộ hành động chung cho nút và NSH keymap mod+z/mod+shift+z, chỉ khi mở Dòng thời gian/Bàn mix. Rời màn hủy đăng ký, callback kiểm lại màn/lịch sử/khóa đồng bộ, không lấy ID theo chọn hiện tại, không lấy khóa nhập văn bản, không auto-repeat, không tự chuyển tiêu điểm. Nhãn trợ năng và nội dung tooltip dùng keymap.label; đã kiểm nhãn trên Web. Tooltip cấu hình nhưng không thấy hiển thị trong ca Web, chưa kiểm Mac. Khi thanh gain khóa trong lần ghi Undo, tiêu điểm có thể về BODY như khóa đồng bộ hiện có; phím tắt không tự lấy lại. Không thay DSP, API, quyền hay cách dựng/xuất.
- Tham khảo [Ardour 8.12, editor_actions.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/editor_actions.cc), GPL-2.0-or-later theo đầu tệp: đăng ký Undo và Redo thành hành động khác với đổi vùng chọn; Stillmix chỉ gọi lịch sử mix hiện có, không lấy lịch sử timeline/persistent của Ardour. Không sao chép/chạy upstream hay thêm phụ thuộc. Hợp đồng keymap của NSH 0.10.0 (138a434), API mod theo nền tảng, notEditing và repeat=false; không tự đoán phím từ chuỗi trạng thái trình duyệt.
- Ca Web/Linux NSH 0.10.0, 1024 × 660 và 1440 × 900, hai kênh WAV số trùng tên, gốc/mute/gain, chọn kênh khác, giữ lệnh đồng bộ và phím lặp, sửa tên/tempo bằng undo/redo cục bộ, ghép ký tự trong ô nhập, điều hướng sang các màn không chỉnh. Hoàn tác/Làm lại trả lại đúng ID/revision, kiểm WAV PCM24/48k theo từng mẫu có dấu, dither và nguồn/master cũ. Phạm vi xác minh là Web/Linux; không phải nghe thiết bị, VoiceOver, bàn phím vật lý/IME macOS, native launch hoặc đo hiệu năng.


## 27/12/2026 · 0.1.122, tùy chọn tự theo đầu phát
- Thêm Tự theo cạnh Đầu phát trong thanh phóng của Dòng thời gian khi có bản nghe thử hiện hành. Mặc định tắt, chỉ đổi khung theo trang khi đang phát, giữ khung nửa mở, mức phóng/độ dài và biên bài; nếu cập nhật bỏ qua nhiều trang, chuyển trực tiếp qua số trang cần thiết. Trong lúc tạm dừng/dừng, chờ phát, tác vụ bận, đọc sóng hoặc bắt đầu chỉnh không tự dịch. Các thao tác phóng/dịch/Vừa clip/Đầu phát/thước/tổng quan, bắt đầu kéo clip tắt chế độ trước khi thay đổi khung; thu về toàn bài, đổi/mất URL bản nghe thử và rời màn hình cũng tắt. Không thay thao tác tua hiện có, không tự lưu/dựng/xuất, không thêm quyền, engine hoặc API.
- Tham khảo [Ardour 8.12, editor_actions.cc](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/editor_actions.cc) (GPL-2.0-or-later theo đầu tệp) và [Transport menu](https://manual.ardour.org/ardours-interface/main-menu/Transport-menu/): Follow Playhead là lựa chọn trang riêng so với Stationary Playhead. Stillmix chỉ tự chọn khung phóng đã có theo đồng hồ bản nghe thử; không áp dụng cuộn liên tục, giữ mặc định tắt, không sao chép mã, chạy upstream hoặc thêm phụ thuộc.
- Ứng viên đầu vừa thanh phóng trên Web nhưng nút Xuất đoạn vượt mép ruler 33 điểm trong fixture Linux headless khi khoảng mẫu có tám chữ số. Thu lề ngang của bốn nút chữ và khoảng cách cục bộ khi Tự theo hiện, giữ nguyên nhãn, cỡ chữ và chiều cao 32; giữ nguyên kiểm tra biên cũ, bổ sung kiểm tra Tự theo.
- Ca Web/Linux NSH 0.10.0 dùng hai nguồn WAV PCM số chẩn đoán 48 kHz, tempo 137, bốn ô nhịp = 336.350 mẫu, khung 42.044 mẫu. Bản cũ cần Đầu phát để đưa đầu phát vào giữa khung. Kiểm tùy chọn tắt/bật, vượt trang, giới hạn trang cuối, thao tác thủ công, kéo/hủy, tạm dừng/dừng, rời màn và chờ đọc lại trạng thái; đối chiếu media, số lần ghi, hai nguồn, master cũ và WAV nghe thử/master với oracle PCM24 stereo 48 kHz độc lập. Đây là luồng Web/Linux, không đo độ trễ cuộn, gapless, hiệu năng toàn app, native macOS, VoiceOver hay phát qua thiết bị thật.

## 27/12/2026 · 0.1.123, giữ khung khi xuất đoạn
- Web/Linux .122, khung [0,168175) tại đầu nhấn chuột, phát thật vượt mốc 168175 rồi nhả trên cùng nút: yêu cầu xuất nhầm trang [168175,336350). Không thay dữ liệu nguồn hoặc bản dựng/master khi đọc.
- Bắt đầu nhấn Xuất đoạn trên thanh khung tắt Tự theo ngay như thao tác thủ công; nhả ngoài nút/hủy không xuất và giữ chế độ thủ công. Nếu NSH chỉ gửi nhấn cuối trong lúc Tự theo còn bật, dừng Tự theo, hiện hướng dẫn nhấn lại thay vì xuất một khoảng chưa xác nhận. Không lưu ảnh chụp khoảng chờ sự kiện nhả; không đổi lệnh xuất clip đã chọn, API, DSP hay MCP.
- Tham khảo NSH v0.10.0 commit 138a434c038b0d7604eb8eaf82719aeb882629b2, website/elements/button.md và crates/nsh-core/src/input.rs (Apache-2.0): onPressDown, onPressUp và Press là các sự kiện khác nhau; PressUp cũng có lúc hủy. Ardour 8.12 commit 10517bff2b2c7b882b453296a939cf5d03174831, gtk2_ardour/export_dialog.cc (GPL-2.0-or-later) phân biệt khoảng xuất đã chọn với khung phát; tham khảo ý tưởng, không chép mã hoặc thêm thư viện.

- Ca thật 1440×900: bản sửa tắt Tự theo ở 2,12 giây, qua mốc 3,503 giây vẫn giữ [0,168175) cùng nút/nhãn rồi xuất đúng 168175 mẫu; nhấn, kéo ra và nhả không gửi yêu cầu, lần chủ động tiếp theo xuất đúng. Thử cả nhấn khi đang phát chưa qua trang, lúc tạm dừng, Enter và giữ Space qua biên trang. Đối chiếu WAV stereo PCM24 48 kHz từng mẫu, nguồn, WAV nghe thử/master và số yêu cầu; kiểm hồi quy xuất khoảng clip và phản hồi mất. NSH Web trong ca này gửi PressDown cho cả Enter/Space. Nhánh chỉ nhận Press là phòng vệ theo hợp đồng sự kiện, chưa kích hoạt được bằng AT/native trong môi trường này; không thay cảnh báo lỗi đang có. Đây là kiểm Web/Linux, chưa kiểm macOS/native, VoiceOver hay cảm nhận thiết bị.

## 27/12/2026 · 0.1.124, tua tới đầu clip WAV
- Ca Web/Linux .123 ở 1440×900 và 1024×660: kênh WAV #2 đặt tại mẫu 162081 (48 kHz), cắt nguồn [17,9617), Vừa clip giữ khung [151881,181881). Tua đầu vùng đúng chức năng tại mẫu 151881, media báo 3,164 s, không phải đầu clip. Không có nút tua trực tiếp đầu clip đã xác minh.
- Thêm Tua đầu clip cạnh Xuất đoạn bản phối: cùng xác minh khoảng đã lưu, chọn đúng kênh/nguồn, dùng một lần đồng bộ rồi tua tới đầu khoảng. Giữ phát hoặc tạm dừng, không tự phát. Hủy kết quả muộn khi lượt chọn/màn thay đổi, Dừng/Tạm dừng, preview đổi hoặc có thao tác thước mới. Không đổi cue vùng/định tuyến/engine/MCP/ghi dữ liệu. Không suy từ mốc yêu cầu nguyên mẫu sang trình phát hoặc thiết bị chính xác mẫu.
- Tham khảo [Ardour 8.12, editor_actions.cc L218–224](https://github.com/Ardour/ardour/blob/10517bff2b2c7b882b453296a939cf5d03174831/gtk2_ardour/editor_actions.cc#L218-L224) (GPL-2.0-or-later): lệnh đến điểm bắt đầu region riêng với vị trí xem và các điểm kết thúc. Stillmix chỉ tới đầu một clip WAV đã chọn/được xác minh, không sao chép mã, không chạy upstream hoặc thêm thư viện.

- Hồi quy Linux headless cho cue vùng/clip 17/17 và xuất đoạn 30/30: kiểm mốc logic 162081 khác mép khung 151881, hành động khi đang phát/tạm dừng, khóa trong lần đọc, chọn kênh khác rồi quay lại, rời màn/Stop/thước, đổi ID/URL/revision và lỗi đọc. Lần chạy thử đầu bị test cuộn lặp tại mép cuối inspector; sửa chỉ điều kiện cuộn khi một nút thực sự bị che, giữ mọi kiểm tra biên/chiều cao. Không đổi bố cục cũ ngoài thêm nút tại đoạn clip.

## 27/12/2026 · 0.1.125, lọc tên WAV trong danh sách hiện có
- Ca Web/Linux .124 với 257 tệp WAV số chẩn đoán riêng biệt; máy chủ trả 256 tên theo giới hạn sẵn có. Kênh liên kết thứ 257 vẫn có cảnh báo ngoài danh sách. Ở 1440×900 và 1024×660, tệp Mưa Piano.wav nằm dưới tầm nhìn hơn 17.000 px, phải cuộn để chọn; đây là khoảng trống thao tác, không phải lỗi nhập.
- Thêm bộ lọc cục bộ, khóa tìm kiếm bỏ dấu/case nhưng thao tác luôn dùng tên gốc chính xác. Ba tên NFC/NFD/ASCII vẫn là ba tệp độc lập. Đếm khớp/tổng; không kết luận "mất tệp" vì không khớp hoặc ngoài giới hạn. Khi chọn nhiều, giữ lựa chọn và thứ tự qua bộ lọc; nếu lựa chọn bị ẩn, hiện số bị ẩn và chặn xác nhận cho tới khi hiện lại toàn bộ lựa chọn. Xóa lọc để xem lại, không đọc tệp/ghi dự án/tự dựng chỉ vì lọc. Giữ giới hạn 16 kênh, cảnh báo ngoài danh sách, hành vi lỗi và quyền API/MCP.
- Tham khảo [LMMS v1.2.2, FileBrowser.cpp](https://github.com/LMMS/lmms/blob/94363be152f526edba4e884264d891f1361cf54b/src/gui/FileBrowser.cpp#L86-L166) (GPL-2.0-or-later): ô lọc và xóa lọc trình duyệt tệp, tìm tên không phân biệt hoa/thường. Stillmix chỉ lọc danh sách phẳng đã nhận, thêm bỏ dấu hiển thị và chặn nhóm có lựa chọn bị ẩn; không sao chép mã, chạy upstream hay thêm thư viện.
- Nghiệm thu cùng fixture và luồng nhập đúng Mưa Piano.wav rồi B-Drum Room.wav, WAV stereo PCM24/48 kHz và báo cáo đỉnh mẫu, pin 257 nguồn/master cũ, chỉ nhập và dựng/xuất theo lệnh rõ ràng. Kiểm nhập NFD chính xác độc lập, trần kênh, bàn phím và bố cục Linux. Không thay engine/định tuyến, không đánh giá tai nghe, native/macOS, VoiceOver hoặc đo độ trễ cho tính năng này.
- Hồi quy Mixer Linux headless 128/128 (3 ca mới, có nhập tên NFD nguyên bản và thử paste mô phỏng trong trình kiểm thử). Pilot .125 Web/Linux cả hai kích thước: tìm ba tên bằng “mua piano”, Enter không thêm kênh, không khớp/khôi phục, chọn chính xác NFC và Drum; nhấn Thêm khi lựa chọn ẩn không gửi yêu cầu. Xóa lọc giữ 1/2 và chỉ một lệnh nhập r7→r8. Mỗi ca chỉ 5 GET hiện có và 5 POST chủ động (hai cặp dựng/xuất trước/sau, một nhập nhóm), không tạo player; giữ 257 nguồn và master cũ. Đối chiếu độc lập 16 WAV logic (2.690.816 từ PCM24 có dấu), 768 ô đỉnh mẫu, WAV trước/sau tương ứng byte-đồng nhất giữa phiên bản và kích thước. Không phải thử clipboard hệ điều hành hay thiết bị/native.
