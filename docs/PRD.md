# Stillmix · PRD

## Mục tiêu
Một bàn mix âm thanh local-first trên macOS dùng Longbridge Native Shell (NSH). Người dùng mở dự án, nghe từng lớp, cân âm lượng và vị trí trái/phải, rồi xuất bản phối mà không sửa file nguồn. Tên Stillmix là tên làm việc; dự án độc lập với Stillframe.

## Người dùng và luồng chính
Người chơi guitar, piano, trống và người làm beat cần phối bản demo nhanh, không phải mở một DAW lớn. Bắt đầu bằng dự án mẫu có guitar, piano, trống và bass tổng hợp. Chọn track → chỉnh gain/pan → mute/solo để đối chiếu → dựng và nghe thử → xuất master WAV. Cần cho biết rõ bản nghe thử thuộc lần chỉnh nào, khi nào phải dựng lại và file đã xuất nằm ở đâu.

## Phạm vi bản đầu
- Mix nhiều track stereo; gain, pan, mute, solo, master, kiểm tra đỉnh và phần dư trước khi méo tiếng khi bộ máy hỗ trợ. Không đặt hiệu ứng lên file gốc.
- Nguồn thử là âm thanh tổng hợp, không chứa bản ghi người dùng. Hỗ trợ stem WAV có sẵn qua đường dẫn tương đối trong dự án khi đã xác minh. Tiếp tục dùng Inputs/. Chưa bật bộ chọn WAV: thử nghiệm Web trên NSH 0.9.0 cho thấy host đọc cả tệp trước khi ứng dụng dùng được dữ liệu và giới hạn tính theo từng tệp. NSH 0.10.0 bổ sung chọn thư mục và kéo thả giữa các view, không thay thế yêu cầu về ngân sách đọc stem. Chỉ cân nhắc lại khi có cách chặn theo ngân sách cả nhóm trước khi đọc hoặc sao chép theo khối từ tệp đã chọn; chưa kiểm native macOS.
- WAV 48 kHz, 24-bit PCM cho master. Xem trước và xuất đều dùng cùng tham số phối. Khi chưa đọc được trạng thái qua cầu nối hoặc đang xác minh lần xuất toàn bài mất phản hồi, không hiện đường dẫn hay cho sao chép/đo bản WAV còn lưu tạm trên giao diện. **Đồng bộ** chỉ đọc lại; không tự xuất. Khi bấm **Sao chép đường dẫn**, hỏi dịch vụ một lần xem đúng bản WAV đó còn khả dụng không. Nếu tệp đã dời hoặc bản xuất hiện tại đã đổi, giữ nguyên clipboard và không tự sao chép đường dẫn khác. Kết quả sao chép chỉ xuất hiện trong lần mở Bản xuất đã gửi lệnh, không gắn vào tệp khác hoặc che thông báo của thao tác mới. Track WAV có thể đặt mốc bắt đầu tuyệt đối và chỉnh mờ riêng ở đầu và cuối; việc này không cắt tệp gốc, đổi tốc độ hoặc cho thay vị trí đoạn trong nguồn. Giao diện nói rõ khi cần dựng lại, không mô tả pipeline offline là hiệu ứng trực tiếp.
- Giao diện NSH có không gian cho danh sách dự án/tài liệu, track và master. PRD, nhật ký và công việc mở trong cùng ứng dụng; bản đầu là tài liệu đọc, nguồn Markdown đi cùng mã.
- Khi Solo đang bật trong bản phối đã xác nhận, cạnh nút **Xuất WAV** toàn bài trên Dòng thời gian, Bàn mix và Bản xuất ghi **WAV giữ Solo**. Tên trợ năng của nút cũng nói rõ phạm vi. Đây là nhắc cho lần xuất tiếp theo, không mô tả tệp cũ; Tắt tiếng vẫn ưu tiên, không tự đổi định tuyến.
- Có thể ước tính trước khi dựng phần cuối clip WAV đang hoạt động nằm ngoài bản phối từ header đã xác minh; sau khi dựng thử hoặc xuất hiển thị báo cáo thực. Không tính phần người dùng đã chủ ý cắt, không đoán đoạn đó có âm thanh và không chặn xuất. Nếu trùng tên, ghi số kênh trong cảnh báo riêng và chi tiết từng clip để người dùng biết clip nào cần đưa vào sớm hơn.
- Master ghi “Cả bản dựng · L/R” cho đỉnh mẫu PCM cao nhất của toàn bản dựng còn khớp, lấy mức lớn hơn giữa trái và phải (dBFS). Thanh không đo trực tiếp khi phát và không phải true peak. “Stereo” chỉ định dạng đầu ra, không có nghĩa cả hai phía đều có tín hiệu.
- Với WAV vừa xuất trong phiên, người dùng có thể yêu cầu FFmpeg cục bộ đo LUFS tích hợp và true peak ước tính. Báo riêng đỉnh mẫu dBFS, không tự chỉnh âm thanh, không cài FFmpeg hay đưa tệp lên mạng. Khi true peak đang hiển thị vượt 0 dBTP, giải thích rủi ro méo khi phát và chỉ cách hạ âm lượng Master, xuất WAV mới rồi đo lại; hạ thêm nếu đỉnh WAV chưa đổi. Không coi 0,0 dBTP hay số đo chưa xác minh là bằng chứng bản xuất an toàn. Nếu kết quả đo còn khớp với WAV toàn số 0, ghi rõ im lặng số thay vì báo chưa xác minh LUFS và true peak. Không suy im lặng từ một kết quả trống hay nội dung quá nhỏ.
- Master có chế độ Nén nhẹ mặc định tắt. Đây là xử lý offline với mức nén dùng chung cho hai kênh, giữ cân bằng stereo. Không tự bù âm lượng và không thay giới hạn bảo vệ đỉnh. Trên Web, nút Nén nhẹ báo trạng thái bật/tắt và giữ tiêu điểm qua lần lưu do chính phím Enter hoặc Space kích hoạt. Không gửi thêm lệnh khi đang lưu hoặc lấy lại tiêu điểm sau khi người dùng đã chuyển đi.
- Dạng sóng có tổng quan và vùng phóng 0,25/0,5 giây. Vùng phóng hiển thị trái/phải từ WAV nghe thử hiện hành, không ước lượng chi tiết từ tổng quan. Có thể tua trong vùng; đổi bản phối hoặc lỗi đọc thì quay lại tổng quan.
- Hoàn tác và làm lại tối đa 20 lần chỉnh mix đã lưu trong phiên đang mở, gồm các cặp mốc cắt và fade. Không hoàn tác thêm/gỡ track; làm mới lịch sử khi cấu trúc dự án hoặc revision bên ngoài thay đổi. Khi chưa xác nhận được lần lưu mix, đọc trạng thái một lần và tạm khóa Phát, chỉnh mix và bản xuất hiện hành; nếu vẫn chưa xác minh được thì chờ Đồng bộ. Không tự gửi lại lệnh, tự dựng hoặc đưa lần lưu chưa xác nhận vào Hoàn tác.
- MCP qua stdio có phạm vi **một dự án local**. Mặc định chỉ đọc nếu có ranh giới này; sửa/xuất cần người dùng cho phép trong cấu hình hoặc qua hành động rõ ràng. Không có lệnh shell tự do, không gửi âm thanh ra mạng, không dùng token của app ở nơi khác. Skill nói rõ lúc nào dùng từng công cụ và các giới hạn.

## Hướng giao diện
- Trong Vị trí của kênh WAV, chỉnh mốc tuyệt đối bằng nút ±1 mẫu trên đồng hồ 48 kHz, cạnh số mẫu đã lưu, để căn transient chính xác không phụ thuộc mức phóng, Bám phách hay sample rate nguồn. Giữ thanh và nút ±10 ms, 0 s; một lần Hoàn tác đảo đúng một nudge. Không cho dịch muộn tới hay vượt cuối bài; mốc đã ngoài bài vẫn được dịch sớm. Không thay tệp, fade, cắt hoặc tốc độ.
- Bấm số BPM trên thanh phát để nhập trực tiếp tempo nguyên 60–200. Enter hoặc Lưu xác nhận một lần; Hủy, nháp không đổi, không hợp lệ hoặc đã cũ không ghi. Một lần Hoàn tác khôi phục tempo trước đó; nút +/− và nhập số ô nhịp vẫn dùng được. Thay tempo đổi lưới và độ dài bài, giữ WAV tại mốc mẫu tuyệt đối, không kéo giãn hoặc tự dựng thử.
- Từ **Bản xuất → Xuất theo ô nhịp**, chọn ô đầu và ô cuối (tính cả hai) mà không cần phóng hay tua. Hiện mốc giờ và khoảng mẫu 48 kHz trước khi xuất. **Xuất đoạn bản phối** lấy từ bản nghe thử còn khớp và giữ nguyên Tắt tiếng, Solo. Nếu chọn cả bài thì dùng **Xuất WAV**. Giữ nguyên bản master và số đo của nó.
- Khi từ Dòng thời gian sang Bàn mix rồi quay lại, giữ đúng độ phóng và hai mốc thời gian. Nếu chọn kênh khác trong Bàn mix, kênh mới vẫn được chọn. Đổi số ô nhịp hoặc BPM, chuyển dự án hay rời hai màn hình chỉnh nhạc sẽ đưa Dòng thời gian về cả bài. Không tự tua, dựng thử hoặc xuất tệp.
- Trên Dòng thời gian, dùng Tab hoặc bấm vào tên kênh hay thân clip. Nhấn ↑ hoặc ↓ để chọn kênh liền kề. Hàng được chọn sẽ cuộn vào tầm nhìn mà không dịch thời gian hay đổi mức phóng. Ở kênh đầu hoặc cuối, nhấn tiếp theo chiều đó sẽ không quay vòng. Tab vẫn đến các điều khiển trong hàng, mũi tên trên thanh âm lượng vẫn chỉnh âm lượng.
- Sau khi dựng thử, phóng vùng cần nghe rồi nhấn **Tua đầu vùng** dưới Tổng quan. Mốc cạnh nút là mép trái của vùng đang xem. Nếu đang phát thì tiếp tục từ mốc đó, nếu đang dừng thì bấm Phát khi muốn nghe. Nhạc không tự dừng ở mép phải. Tua không tự dựng, xuất tệp hay chỉnh bản phối.
- Nếu bấm thước trong lúc **Tua đầu vùng** đang xác minh, chỉ tua một lần tới điểm bấm cuối nếu bản nghe thử, vùng và lượt mở Dòng thời gian vẫn còn hiệu lực. Không tua muộn sau Tạm dừng, Dừng, đổi vùng, rời màn hình hoặc khi không xác minh được bản nghe thử. Không thêm lần đồng bộ hay nới khóa chỉnh sửa.
- **Lặp cả bài** áp dụng cho toàn bộ bản nghe thử, kể cả khi phóng một đoạn. Trên Web, trình đọc màn hình nhận trạng thái bật/tắt của nút ở cả Dòng thời gian và Bàn mix. [AudioPlayer của NSH 0.10.0](https://github.com/longbridge/nsh/blob/138a434c038b0d7604eb8eaf82719aeb882629b2/docs/dev/audio-design.md#L189-L211) chỉ có cờ lặp toàn tệp, chưa có cặp mốc A/B. Cần kiểm khả năng lặp chính xác trong trình phát macOS trước khi cung cấp lặp vùng.
- Mở dự án ở Dòng thời gian đa track. Nhãn trợ năng của nút chọn kênh, thân clip và thanh âm lượng luôn có số thứ tự hiện tại và tên kênh, kể cả khi hai kênh trùng tên. Thân clip vẫn giữ thông tin thời điểm và hướng dẫn chỉnh; điều hướng giữ nguyên ID kênh. Giữ giá trị kéo cục bộ; chỉ ghi lúc thả ở đúng kênh và cùng phiên bản dự án, không áp thao tác cũ khi đã đổi kênh hoặc đổi màn hình. Trên Web, các thanh gain, pan và fade vừa chỉnh bằng bàn phím giữ tiêu điểm trong khi tự lưu; không nhận bước mới lúc bận và không lấy lại tiêu điểm sau khi người dùng đã chuyển đi. Giữ một phím chỉnh chỉ thay giá trị tạm; nhả lưu một lần. Tab hoặc đổi kênh trước khi nhả hủy giá trị tạm. Cùng một thước ô nhịp và giây cho mọi lane; thanh phát luôn sẵn. Chọn track để mở bảng chỉnh, có thể gập bảng này. Bàn mix vẫn là chế độ riêng cho fader và điều khiển chuyên sâu.
- Học cấu trúc làm việc từ [Logic Pro](https://support.apple.com/guide/logicpro/arranging-regions-lgcp4d686a1a/10.7/mac/11.0), [Ableton Live](https://www.ableton.com/en/manual/arrangement-view/) và [REAPER](https://www.reaper.fm/userguide.php); [Sweep](https://github.com/Lunarion31/Sweep) là tham chiếu về độ gọn, không phải cấu trúc app âm thanh. Không sao chép nhận diện hay tài sản. 
- Ở kênh Synth, các vạch là mốc nốt từ engine, không phải dạng sóng hay dữ liệu MIDI người dùng. Khi chưa có độ dài xác minh của WAV, chỉ hiện mốc bắt đầu. Có thể kéo ngang clip WAV trên timeline, tùy chọn bám phách và hoàn tác cả lượt kéo. Có thể kéo mép thật của clip WAV đã được xác minh độ dài để cắt đầu/cuối. Không kéo sang kênh khác; các điều khiển vị trí/cắt/fade vẫn có trong bảng chỉnh. Nhấn Esc lúc đang giữ thân hoặc mép clip để hủy, kể cả khi tiêu điểm bàn phím vẫn ở thanh phát; không đổi cài đặt hay chế độ phát khi hủy. Đổi kênh lúc xác minh lần thả sẽ hủy lượt cắt. Nếu bản nghe thử vẫn còn khớp, kéo lại tay nắm mà không cần dựng lại.

- Trên Dòng thời gian, **Đọc dạng sóng nguồn** hiển thị tối đa 96 cột đỉnh từ PCM gốc cho một clip WAV được chọn, trước đổi tần số, gain, fade và hiệu ứng. Phần đang đặt trong bài tối đa 40 giây. Đây chỉ là lớp hiển thị, kể cả khi chưa dựng bản nghe thử; không mở tính năng kéo mép dựa trên lớp này. Không vẽ sóng giả, không quét khi chỉ tua hoặc thay đổi lựa chọn. Nếu clip bắt đầu ở hoặc sau cuối bản phối, chỉ cách đưa clip vào trong bài và không gửi yêu cầu đọc làm mất sóng đã đọc của kênh khác. Clip còn ít nhất một mẫu vẫn đọc được trong giới hạn thường. Nếu kênh được chọn đang tắt tiếng hoặc không thuộc nhóm Solo, cạnh nút đọc ghi rõ lý do. Tắt tiếng ưu tiên hơn Solo; lời nhắc đưa clip vào bản phối và lỗi đọc giữ nguyên. Không tự đọc, đổi cách định tuyến hay hiển thị lại sóng không còn khớp.
- Với cùng một bản nghe thử còn khớp, có thể xem đồng thời tối đa bốn dạng sóng đã đọc gần nhất. Chọn lần lượt từng kênh WAV và bấm **Đọc dạng sóng nguồn**. Khi chuyển kênh, sóng vẫn ở đúng clip, còn đường fade và tay nắm cắt chỉ hiện trên clip đang chọn. Khi đang đọc thêm một clip, lần đồng bộ nền vẫn giữ kết quả đã đọc nếu nguồn, đoạn và bản nghe thử còn khớp; không hiện số đo dở dang. Nếu lần đọc mới không có kết quả, giữ những dạng sóng khác còn khớp và chỉ báo giới hạn ở clip vừa yêu cầu. Nếu chưa có số đo, giữ màu, nhãn và mốc thời gian, không lấy sóng Master thay thế.

- Có thể thu/phóng ngang dòng thời gian, phóng quanh clip WAV đang chọn hoặc tới vị trí phát. Dùng một thước thời gian cho đầu phát, thao tác kéo/cắt và dạng sóng. Góc nhìn không thay mẫu âm thanh, không ghi dự án, không gán mép khung nhìn là mép clip.

- Khi bản dựng còn khớp, clip WAV được chọn có đường Fade clip chỉ đọc, riêng với sóng nguồn và cuộn/phóng theo timeline. Mức fade hiện theo phần mẫu thật còn lại sau cắt; không thêm điều khiển trùng với mép cắt, không đoán nếu báo cáo thiếu hoặc đã cũ.

- Xuất riêng đoạn timeline đang hiển thị từ bản nghe thử còn khớp, WAV 48 kHz/24-bit stereo của bản phối hiện tại, giữ Tắt tiếng và Solo, đúng mẫu và tách khỏi bản xuất đầy đủ. Không xuất riêng kênh đang chọn. Không tự dựng bù khi bản nghe thử thay đổi và không mở thêm quyền MCP.

- Khi đổi giữa Dòng thời gian và Bàn mix, đưa hàng kênh đang chọn vào khung một lần nếu cần; không đổi focus, đầu phát, vùng thời gian hay dữ liệu dự án.
- Bàn mix hiện số thứ tự hai chữ số ngay cạnh tên để đối chiếu với Dòng thời gian, kể cả khi trùng tên và vị trí. Sau khi thêm/gỡ kênh, số theo thứ tự mới; thao tác vẫn nhắm đúng ID kênh, không dùng số hiển thị làm ID. Nhãn trợ năng của đỉnh mẫu từng kênh cũng nêu số thứ tự và tên, giữ ngữ cảnh sau EQ/pan, trước vang và đơn vị dBFS. Không biến số đo của bản dựng thành đồng hồ trực tiếp.
- Trên Web, Mute/Solo trong Bàn mix và Dòng thời gian giữ tiêu điểm khi lưu chính thao tác Enter/Space của nút. Không ghi khi đang bận hoặc vì giữ phím; sau khi chuyển tiêu điểm, không kéo tiêu điểm về nút cũ. Nút có trạng thái bật/tắt trong cây trợ năng Chromium.

- Khi bấm Vừa clip hoặc Mốc WAV, đưa hàng đã chọn vào tầm nhìn cùng với vùng thời gian đích, kể cả khi mức phóng đã đúng. Không can thiệp lúc cuộn tay hoặc tua.

- Khi thêm WAV, chỉ tự chọn kênh mới (kênh đầu tiên nếu thêm nhóm) nếu vẫn ở đúng màn Nguồn WAV đã gửi lệnh. Rời màn đó không hủy lần thêm. Kết quả đến muộn không đổi kênh đang chỉnh, kể cả khi đã quay lại Nguồn WAV trước khi nhận kết quả.

- Trong **Nguồn WAV**, tên trợ năng của nút Thêm kênh nêu đầy đủ tên tệp. Trước khi gỡ kênh có hoặc không có tên tệp trong danh sách, phần hướng dẫn và tên trợ năng của nút nêu rõ: WAV gốc còn, các chỉnh sửa của kênh mất và Hoàn tác không khôi phục kênh. Nút vẫn ghi ngắn **Gỡ kênh** và tên trợ năng giữ số kênh hiện tại. Thêm lại cùng WAV tạo kênh mới với thiết lập mặc định.

- Nếu danh sách WAV được lọc đang rỗng, màn hình thêm kênh và Nguồn WAV chỉ nói chưa thấy WAV phù hợp. Gợi ý kiểm tra tên tệp (tối đa 180 ký tự) và nhấn Làm mới, không kết luận thư mục trống hoặc tệp đã mất.
- Luôn có cách gỡ thủ công kênh WAV đang liên kết dù tên nguồn không có trong danh sách hiện tại. Không kết luận tệp đã mất chỉ vì danh sách bị giới hạn; không tự gỡ hoặc xóa tệp. Nếu lần dựng hoặc xuất xác nhận không tìm thấy WAV đã liên kết, nêu số kênh và cách khôi phục trong Inputs/ hoặc gỡ trong Nguồn WAV. Không gọi tệp hỏng, lỗi quyền hoặc lỗi đích là mất nguồn. Khi lần đồng bộ nền xác nhận lỗi vắng tệp không còn là trạng thái tác vụ hiện tại, bỏ lời nhắc đó. Vẫn phải chủ động dựng thử để kiểm âm thanh; việc tệp xuất hiện không xác nhận nó đọc được.

- Khi nguồn WAV đã xác minh bị ngắn đến mức điểm đầu cắt không còn mẫu, hiển thị cách sửa trước khi dựng. Phân biệt với âm lượng bằng 0, tắt kênh hoặc nằm ngoài bản phối. Không tự sửa cắt hay chặn xuất.

- Hướng dẫn chỉnh clip rỗng phải chỉ rõ số kênh, kể cả khi trùng tên. Không gợi ý Bỏ cắt trên kênh đang chọn nếu đó không phải kênh có cảnh báo.

- Trong bảng Cắt clip, Enter từ một trong hai ô áp dụng cùng cặp mốc như nút Lưu. Không áp dụng khi mốc chưa hợp lệ, không đổi, đang bận hoặc bản nháp không còn khớp.

- Khi Trái / phải đã xác nhận ở một cực và Độ vang khác 0, bảng chỉnh nhắc vang stereo có thể sang bên còn lại dù tín hiệu khô chỉ một bên. Đặt Độ vang 0% nếu cần riêng kênh đó chỉ ở một bên; không đổi thiết lập tự động. Vang được gửi sau EQ, âm lượng và pan; chỉ dựng trong thời lượng bản phối.

- Nếu một WAV có trong Nguồn WAV được liên kết từ nhiều ID kênh hiện có, chỉ liệt kê tên tệp một lần; bên dưới có số và tên từng kênh cùng nút Gỡ nhắm theo ID kênh. Không tự gỡ kênh khác, không xóa tệp, không thêm bản sao tệp hay đổi điều kiện nhập. Nếu chỉ còn một kênh liên kết, giữ hàng đơn như trước.

## Tiêu chí nghiệm thu
1. Tạo dự án demo và nghe được bản mix thực. Khi giảm gain, đổi pan hoặc mute/solo, waveform hoặc các phép đo trên bản xuất phản ánh đúng thay đổi. Track không solo/mute hoạt động theo luật thống nhất.
2. File xuất đọc được bằng công cụ độc lập; kiểm sample rate, bit depth, stereo, thời lượng, peak, và trạng thái khi render lỗi. Render lặp lại giữ kết quả trong kiểm thử xác định. Không thay dữ liệu nguồn.
3. Kiểm tra thật NSH → service → file âm thanh, ba trang tài liệu, và phiên MCP stdio. Ghi rõ cái gì chỉ kiểm được trên Linux: NSH headless và file đã giải mã không chứng minh nghe/khởi chạy trên máy Mac.
4. Xác minh giới hạn dữ liệu, file ngoài dự án, đầu ra trùng và phục hồi khi tác vụ thất bại. Không phát hành GitHub, gửi nhạc ra ngoài hay xóa bản ghi trong vòng tự động.

## Các chặng tiếp theo
- Khi nhóm chứa một WAV không đọc được, không thêm kênh nào. Chỉ báo tệp trong nhóm đang nhập; bỏ chọn hoặc hủy không xóa cảnh báo về giao dịch chưa xác nhận.
- Chặng 1: kết nối giao diện, mixer offline, demo, WAV, tài liệu và MCP. Chốt từng mục theo bằng chứng chạy.
- Chặng 2: xác minh UI macOS thật và nghe đối chiếu; import bằng picker gốc, waveform/trim chính xác, chuẩn hóa sample rate có kiểm thử, undo/redo. Đo latency thật riêng.
- Chặng 3: engine nghe trực tiếp, EQ tham số, nén/limiter được đo, automation theo thời gian, thu input, MIDI và thêm nhạc cụ. Chỉ gọi là “chất lượng cao” sau khi kiểm tra méo tiếng, headroom, null test/so sánh và nghe trên thiết bị phù hợp.
- Chặng 4: kiểm tra gói macOS sạch, ký, notarize và hướng dẫn phát hành. Chưa nằm trong bản thử Linux.

## Giới hạn tài nguyên khi dựng WAV
- Không giữ khối stereo xen kẽ sau khi tách kênh, không thêm thư viện mặc định. Chấp nhận tối ưu khi đầu ra WAV, báo cáo và xử lý lỗi giữ nguyên.
- Khi bản nghe thử hết hiệu lực, giải thích bước dựng lại; nếu chưa xác nhận được tệp đã xuất, yêu cầu kiểm tra Exports/ thay vì tự gửi lại. Chỉ bỏ khâu đóng gói từng mẫu khi toàn bộ khối đầu ra đã là zero.
- Khi nghe thử lần đầu sau bản xuất master cùng phiên, chỉ dùng lại WAV đã xác minh cho đúng bản phối. Bản nghe thử vẫn là tệp riêng; Dựng lại phải chạy bộ trộn.
- Bảng chỉnh luôn xác định kênh đang chỉnh bằng số và tên, kể cả khi hàng kênh không còn trong tầm nhìn.
- Khi clip hẹp, giữ nhãn dễ đọc mà không đổi tọa độ hoặc mốc cắt. Thời lượng thay cho hai mốc là của clip trong bản phối, không phải phần đang thấy.
- Tối ưu đóng gói PCM24 chỉ được chốt khi mọi mã và WAV/báo cáo đối chứng khớp từng byte, có ghi rõ chi phí bộ nhớ.
- Nhãn trợ năng của Mute/Solo nhận diện tên và số hiện tại của kênh, kể cả trùng tên, không đổi lệnh được gửi.
- Hiển thị rõ phần cuối tên WAV dài trong danh sách nhập, giữ tên gốc cho thông báo, nút trợ năng và thao tác yêu cầu.
- Khi cuộn, chỉ vẽ lại vì thay đổi khả năng hiển thị ở hàng thật sự vào hoặc ra khỏi khung. Không đổi lượng dạng sóng giữ trong phiên.
- Khi nhập nhóm bị từ chối, chỉ nêu tên tệp vắng sau lần làm mới đã xác minh, không suy nguyên nhân hoặc tự nhập lại.
- Ở vùng đang phóng, thao tác thu rồi phóng về cùng mức phải giữ mốc mẫu nếu vùng không bị kẹp vào đầu hoặc cuối bản phối.

- Dòng thời gian và Bàn mix chia sẻ một trình phát của phiên. Nếu tua trước lần phát đầu, đổi qua lại hai màn hình và phóng vùng không dừng phát hay thay bản nghe thử. Dừng hoặc hết bài (khi không lặp) đưa đầu phát về đầu và chờ lệnh Phát.

- Nếu trình phát không mở được bản nghe thử, giữ bước thử lại bằng nút **Phát** khi bản vẫn khớp, không quy lỗi cho thiết bị khi chưa biết nguyên nhân. Nếu không xác minh được bản khi bấm Phát, hướng dẫn **Đồng bộ** trước. Chỉ khi trạng thái mới xác nhận bản còn khớp mới bật Phát; không tự phát lại, dựng hoặc xuất.

- Nếu lệnh dựng hoặc xuất WAV toàn bài bị từ chối vì trùng tác vụ khác trên cùng dự án, báo rõ lệnh trước chưa bắt đầu và nút để thử lại thủ công. Không suy ra tác vụ đó còn chạy, không tự gửi lại lệnh và không thay bản nghe/bản xuất còn hợp lệ.
- Trước khi thêm một hoặc nhiều stem, Nguồn WAV ghi rõ WAV PCM số nguyên 16/24/32-bit, không nhận 32-bit float. Nếu nhóm bị từ chối, chỉ nêu đúng tệp mà dịch vụ đã nhận diện và gợi ý tạo WAV PCM 24-bit/48 kHz mới; không đoán nguyên nhân hay thêm dở nhóm.
