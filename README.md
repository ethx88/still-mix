# Stillmix 0.1.142 · bản thử NSH

Stillmix là một bàn mix âm thanh cục bộ hướng tới macOS, tách riêng với Stillframe. Dự án có bản mẫu tổng hợp guitar, piano, trống và bass, nên có thể thử mà không cần thu âm hay tải nhạc lên. [PRD](docs/PRD.md) · [Nhật ký](docs/JOURNAL.md) · [Công việc](docs/TASKS.md)

Trong **Dòng thời gian → Vùng đã chọn**, dòng **Nguồn** nêu **WAV · 44,1 → 48 kHz** hoặc **WAV · 96 → 48 kHz** nếu bản dựng hiện hành đã xác nhận rõ tần số gốc và độ dài quy đổi cho đúng clip. Đây là hai đồng hồ mẫu, không phải đổi tốc độ hay khẳng định mọi mẫu nguồn đã phát (kênh tắt vẫn có metadata). Khi thiếu/cũ/lỗi/chưa xác nhận dữ liệu, giữ nhãn WAV chung, không suy từ việc thiếu trường rằng nguồn là 48 kHz. Không đọc thêm tệp, dựng, ghi hoặc đổi nguồn.

Trong **Bản xuất → Xuất theo mẫu / Xuất theo ô nhịp**, khi cả hai mốc hợp lệ, nhấn Enter ngay trong một ô số để xuất đoạn bằng cùng lệnh với nút **Xuất đoạn bản phối**. Phím chỉ có hiệu lực khi ô đó có tiêu điểm; Tab, đổi màn, đóng bảng, ghép ký tự và tổ hợp phím giữ hành vi cũ. Không lặp lần xuất khi giữ Enter, không tự dựng hoặc xuất toàn bài; nếu mất phản hồi vẫn phải kiểm tra Exports/. Đã kiểm Web/Linux, chưa kiểm native macOS.

Cạnh **Xuất WAV** toàn bài, Stillmix báo **0 kênh vào mix** nếu tất cả kênh đã xác nhận đều tắt tiếng, hoặc **Solo · 0 kênh mix** khi các kênh Solo đều tắt tiếng và các kênh còn lại bị loại. Kiểm tra Tắt tiếng/Solo trước khi xuất. Đây là lời nhắc định tuyến cho lượt xuất tiếp theo, không phải phép đo âm thanh hay nhận xét tệp cũ; vẫn cho phép xuất chủ động. Có kênh trong mix chưa bảo đảm có tiếng. Không đổi Mute/Solo, nguồn hoặc DSP; ẩn lời nhắc khi chưa xác nhận hoặc lỗi.

Khi dựng ngoại tuyến kênh WAV stereo đặt Trái/phải đúng cực ±1, Stillmix bỏ xử lý EQ của phía có hệ số cân bằng bằng 0 cố định trong lần dựng. Giữ nguyên phía còn lại, lịch sử của EQ có ích, Room stereo, đỉnh mẫu, hủy và WAV xuất; mono và mọi pan chưa tới cực không dùng đường bỏ này. Không thay âm thanh, không đọc ít nguồn hơn và không cam kết tốc độ phát trực tiếp.

Nếu thư mục **Exports/** không ghi được, Stillmix nêu rõ quyền ghi hoặc chỗ trống cần kiểm tra. Sửa thư mục rồi tự bấm **Xuất WAV**; không ghi đè bản trước.

Nếu mất phản hồi khi xuất WAV toàn bài, Stillmix đọc lại bản xuất hiện tại. Nếu có bản WAV mới khớp đúng bản phối, giao diện chỉ báo có tệp mới để mở trong **Bản xuất**, không tự xuất lại hoặc xác nhận giao dịch trước.

Nếu mất phản hồi sau khi thêm nhiều WAV, khi đọc lại thấy đủ các tệp đã có kênh, Stillmix báo tình trạng hiện tại và đưa ra nút về Dòng thời gian. Không tự gửi lại lệnh nhập.

Nếu rời **Nguồn WAV** khi đang thêm một tệp, bản phối vẫn nhận tệp khi lần thêm thành công, nhưng không tự đổi kênh đang chỉnh. Nếu vẫn ở đúng màn đã gửi lệnh, kênh mới được chọn như trước.

Khi nhập nhiều tệp, một WAV không qua kiểm tra định dạng và tệp trước khi ghi sẽ chặn cả nhóm. **Nguồn WAV** nêu tên tệp để bỏ chọn hoặc gợi ý xuất thành tệp WAV mới (PCM 24-bit, 48 kHz). Hướng dẫn định dạng luôn hiện cả khi chọn nhiều. Lỗi này không theo sang Dòng thời gian.

**Nguồn WAV** còn nhận PCM số nguyên WAVE_FORMAT_EXTENSIBLE có 24 bit hợp lệ căn trái trong ô 32 bit, cùng giới hạn mono/stereo, 44,1/48/96 kHz và bố trí kênh hiện có. 8 bit đệm thấp phải bằng 0. Bước thêm kênh vẫn chỉ kiểm tra định dạng/nguồn, không quét toàn bộ tệp; khi dựng/đổi tần số hoặc đọc dạng sóng, nếu thấy bit đệm khác 0 trong khối mẫu thực sự đọc thì báo lỗi, không công bố bản dựng/xuất mới. Không khẳng định phần bị tắt tiếng, bị cắt bỏ hoặc ngoài bài đã được đọc. Không sửa nguồn hay nhận thêm float/dạng nén/chiều rộng hiệu dụng khác. Bản xuất vẫn là PCM24 stereo 48 kHz đóng gói 3 byte/mẫu.

Nút **Đặt lại pan, EQ và vang** chỉ bật khi ít nhất một trong bốn giá trị của đúng kênh đã xác nhận (pan, âm trầm, âm cao, vang) khác 0. Kênh đã trung tính không tạo lệnh mix thừa hoặc làm mất lời nhắc kiểm tra Exports/ sau một lần xuất đoạn chưa xác nhận. Vẫn đặt lại giá trị rất nhỏ dù phần hiển thị được làm tròn; không đổi gain, Tắt tiếng, Solo, nguồn, quyền hay DSP.

Để tinh chỉnh âm lượng đầu ra, bấm **dB** cạnh Nén nhẹ trong **Master**. Đây là gain của Master, không phải đỉnh mẫu dBFS hoặc mức LUFS/true peak đo được. Nhập số thập phân từ −60 đến +12 dB, dấu phẩy hoặc chấm, không bị làm tròn về bước 0,5 dB của fader. Mở ô nhập giữ đúng giá trị đã xác nhận; Enter/Lưu chỉ ghi khi đổi giá trị hợp lệ, Esc/Hủy không ghi. Khi rời màn hoặc dự án đổi, bản nháp không thể ghi muộn. Dùng Hoàn tác/Làm lại trong hai màn chỉnh; thanh fader và Nén nhẹ vẫn có chức năng cũ sau khi đóng nháp. Nếu thay gain, dựng lại/xuất chủ động (và đo lại nếu cần); không tự dựng, xuất, đo hay bảo đảm mức true peak.

Trên NSH Web, thanh âm lượng hoặc trái/phải giữ tiêu điểm qua lần lưu do chính phím mũi tên kích hoạt. Nút **Nén nhẹ** cũng giữ tiêu điểm khi dùng Enter hoặc Space. Chờ lưu xong để chỉnh tiếp; Tab và đổi màn hình vẫn hoạt động bình thường.

Nếu đổi kênh hoặc đổi màn hình khi còn giữ thanh trượt, Stillmix bỏ thao tác đang kéo thay vì áp giá trị vào kênh vừa chọn. Kéo và thả bình thường vẫn lưu một lần.

Khi bấm **Đo LUFS** và lần đồng bộ xác nhận bản WAV đã xuất không còn hợp lệ, Stillmix giữ chỉ dẫn xuất lại thay vì thay bằng thông báo chung. Khi không xác nhận được tình trạng, vẫn dùng thông báo chung.

Trong **Dòng thời gian** khi phóng và có bản nghe thử hiện hành, bật **Tự theo** để khung tự dịch từng trang khi đầu phát ra khỏi khung. Mặc định tắt; không tua hay dựng lại. Dừng/tạm dừng hoặc chờ đồng bộ không tự dịch; thao tác phóng, dịch, Vừa clip, Đầu phát, thước, tổng quan hoặc bắt đầu kéo clip sẽ tắt Tự theo để người dùng chủ động chỉnh. Rời Dòng thời gian, thu về Cả bài hoặc bản nghe thử đổi/mất hiệu lực cũng tắt tùy chọn. Bắt đầu nhấn **Xuất đoạn** trên thanh khung sẽ tắt Tự theo và giữ nguyên khoảng đang thấy; hủy nhấn không xuất, khung vẫn ở chế độ thủ công. Nếu kích hoạt nút chỉ nhận sự kiện nhấn cuối khi đang Tự theo, nút giữ khung và yêu cầu nhấn lại, không tự xuất. Vùng đã chọn của clip không đổi.

Trong **Dòng thời gian** và **Bàn mix**, dùng Ctrl+Z (Command+Z trên bàn phím Apple theo NSH) để Hoàn tác, Ctrl+Shift+Z (Command+Shift+Z) để Làm lại. Nhãn trợ năng của nút ghi phím tương ứng nền tảng. Tooltip được cấu hình qua NSH; không thấy tooltip trên Web/Linux trong ca thử. Phím tắt chỉ hoạt động ngoài ô nhập, không lặp khi giữ phím, và dùng đúng lịch sử chỉnh mix đã lưu. Nút chuột vẫn dùng được; khóa đồng bộ hiện có có thể đưa tiêu điểm về vùng chính (BODY trên Web), không tự lấy lại tiêu điểm. Dựng lại để nghe sau mỗi lần đổi. Đã kiểm Web/Linux, chưa nghiệm thu phím native macOS.

Nếu Đồng bộ hoặc lượt đọc trạng thái định kỳ xác nhận nội dung dự án khác dù revision giữ nguyên, Stillmix cập nhật thiết lập đã đọc ngay cả khi chưa có lần chỉnh nào, để lần Hoàn tác đầu tiên trở về đúng giá trị trước lần chỉnh mới. Nếu đang có lịch sử Hoàn tác/Làm lại, bỏ cả hai lịch sử cũ để không áp dụng bước của trạng thái trước. Chỉ đổi bản nghe thử, chứng nhận xuất/đo hoặc thứ tự khóa JSON không xóa lịch sử. Đây là bảo vệ sau khi đọc được thay đổi, không khóa tệp trước một thao tác bên ngoài chưa được đọc; các chỉnh sửa mới vẫn tạo lịch sử bình thường.

Trong **Bàn mix**, chọn kênh nguồn rồi bấm **Chép mix**, chọn kênh đích và bấm **Dán mix**. Chỉ chép năm thiết lập âm lượng, pan, hai dải EQ và độ vang; giữ Tắt tiếng/Solo, tên, tệp, mốc đặt, cắt và fade của đích. Bản chép là ảnh chụp các giá trị tại revision đã hiện, không có liên kết với kênh nguồn, không dùng clipboard hệ thống và mất khi rời Bàn mix. Không ghi khi chép hay khi đích đã cùng thiết lập; Dán thay đổi một lần qua lệnh mix và có thể Hoàn tác/Làm lại.

Ở đầu bảng Chỉnh kênh, nút bút chì **Đổi tên** đổi tên hiển thị của đúng kênh. Enter/Lưu ghi tên hợp lệ, Esc khi ô đang giữ tiêu điểm ngoài composition hoặc Hủy bỏ nháp không ghi; Esc ở điều khiển khác không hủy nhầm. Không hủy lệnh đã gửi khi đang chờ xác nhận. Nếu tên hợp lệ chỉ khác cách mã hóa Unicode tương đương canonical (NFC/NFD), giữ nguyên chữ đã lưu: Lưu không khả dụng, Enter đóng nháp không ghi/làm mất bản nghe thử. Không bỏ dấu, gộp ký tự tương thích, xén dấu cách, chuẩn hóa tên lưu hay nới giới hạn 96 mã ký tự Unicode. Hoàn tác/Làm lại như cũ; không đổi tệp nguồn hoặc tự dựng.

Trong **Dòng thời gian** và **Bàn mix**, chọn đúng kênh rồi bấm **dB** cạnh tên kênh ở đầu bảng chỉnh để nhập âm lượng từ −60 đến +12 dB, bước 0,1 dB (dấu phẩy hoặc chấm). Enter/Lưu áp dụng một lần, Esc/Hủy không ghi. Thanh trượt bước 0,5 dB vẫn dùng được; đây là gain của kênh, không phải đỉnh dBFS. Dựng lại để nghe sau khi lưu.

Sau khi dựng thử, ở **Dòng thời gian → Vùng đã chọn** của clip WAV, xem khoảng mẫu 48 kHz đã được xác minh và bấm **Xuất đoạn bản phối** để xuất đúng khoảng clip (không gồm mốc kết thúc). Đây là đoạn của toàn bản phối theo Tắt tiếng/Solo hiện tại, không phải stem riêng hay file nguồn. Không phụ thuộc khung phóng; đoạn toàn bài vẫn dùng Xuất WAV. **Tua đầu clip** trong Vùng đã chọn đưa đầu phát tới mốc đặt của đúng clip WAV đã xác minh, kể cả clip phủ toàn bài (lúc đó không có nút Xuất đoạn bản phối). Không phải mép khung hay mốc cắt trong tệp nguồn. Nếu đang phát thì tiếp tục phát; nếu dừng/tạm dừng vẫn không tự phát. Mốc yêu cầu là mẫu nguyên 48 kHz, trình phát có thể làm tròn thời gian. Nghe toàn bản phối, không tự Solo hoặc dựng lại.

Trong mục **Fade** của kênh WAV, **Nhập mẫu** mở hai độ dài yêu cầu theo mẫu 48 kHz (0–48000). Lưu cả cặp một lần, hoặc Hủy. Thanh trượt theo mili giây vẫn dùng được; khi dựng, mỗi fade không dài hơn phần clip thực sự nằm trong bài. Không cắt nguồn hay tự dựng lại.

Khi phối WAV, Stillmix bỏ phép cộng ở các khối đuôi đã hết mẫu và hoàn toàn im lặng, chỉ với kênh không dùng EQ hay gửi vang. Không thay độ dài, biên cắt, âm thanh hoặc phần đuôi hiệu ứng.

Các ô đã nhập trong **Xuất theo ô nhịp** được giữ sau khi xuất WAV toàn bài hoặc đo LUFS thành công nếu vẫn dùng đúng dự án và bản nghe thử. Không tự xuất đoạn; ô bị xóa nếu bản nghe thử đổi hoặc không còn xác minh được.

Khi bấm tên một kênh trong **Bàn mix**, điểm focus bàn phím chuyển tới chính nút tên kênh đó. Enter hoặc Space không còn kích hoạt Mute/Solo ở kênh cũ; Tab tới Mute để bật tắt kênh đang thao tác.

Nhãn ô nhịp và phách ở thanh điều khiển dùng cùng mốc mẫu làm tròn với thước. Ở đầu một ô, nhãn hiện phách 1 của ô mới; không đổi cách tua hay xuất.

Khi đổi giữa **Dòng thời gian** và **Bàn mix**, màn hình đưa hàng của kênh đang chọn vào khung nếu cần. Vùng thời gian vẫn giữ nguyên; sau đó có thể cuộn tay mà không bị kéo lại.

**Vừa clip** và **Mốc WAV** cũng đưa hàng đang chọn vào khung khi phóng đến đoạn. Bấm lại vẫn tìm được đoạn sau khi đã cuộn sang hàng khác.

Nếu tệp WAV của kênh không xuất hiện trong danh sách, mở **Nguồn WAV** để xem tên liên kết và gỡ kênh nếu cần. Nếu đã đổi tên tệp, có thể khôi phục tên cũ rồi bấm **Làm mới** để giữ thiết lập. Bấm **Gỡ kênh** để xem lại số kênh, tên và tệp WAV, kể cả khi nhiều kênh dùng cùng một tệp hoặc tên nguồn không hiện trong danh sách. Chỉ **Xác nhận gỡ kênh** mới gửi lệnh; Hủy, Esc hoặc bấm ngoài hộp xác nhận không ghi gì. Nếu trạng thái dự án hoặc đích đã xem thay đổi khi hộp còn mở, hủy rồi kiểm tra lại; máy chủ vẫn kiểm revision khi nhận lệnh. Thao tác gỡ không xóa tệp WAV gốc nhưng bỏ các chỉnh sửa của kênh khỏi bản phối. Hoàn tác không khôi phục kênh đã gỡ; thêm lại cùng WAV tạo kênh mới với thiết lập mặc định.

Nếu điểm đầu cắt đã tới hoặc qua cuối WAV, Stillmix báo kênh nào không còn mẫu và chỉ cách chỉnh trong **Cắt clip**. Thông báo không sửa thiết lập hoặc chặn xuất.

Cảnh báo clip rỗng chỉ rõ số kênh, kể cả khi trùng tên. Nếu đang chọn kênh khác, Stillmix nhắc chọn đúng kênh trước khi chỉnh.

Nếu vừa xuất master và chưa có bản nghe thử ở phiên này, **Dựng thử** có thể dùng lại WAV đã xuất sau khi kiểm tra bản phối và nguồn còn khớp. **Dựng lại** vẫn chạy bộ trộn.

Số và tên kênh đang chỉnh luôn hiện phía trên bảng **Chỉnh kênh**, kể cả khi cuộn danh sách và bảng chỉnh. Điều này giúp xác nhận đúng kênh khi nhiều kênh có cùng tên.

Nhãn thời gian trên clip WAV giữ chiều rộng chữ bình thường. Khi clip quá hẹp cho hai mốc, app hiện thời lượng; nếu vẫn không vừa thì ẩn dòng này. Ô **Vùng đã chọn** vẫn giữ chi tiết.

Bước ghi WAV PCM 24-bit dùng ít CPU hơn trong thử nghiệm Linux. Cách phối, mức âm lượng và đầu ra không đổi.

Nhãn trợ năng của Mute/Solo trên Dòng thời gian và Bàn mix có cả số và tên kênh, nên phân biệt được hai kênh trùng tên. Chữ trên nút và thao tác không đổi.

Trong **Nguồn WAV**, tên tệp dài được rút gọn theo chiều rộng và giữ phần cuối, giúp phân biệt các stem cùng tiền tố nhưng khác đuôi như L/R. Tên gốc và nhãn trợ năng vẫn đầy đủ.

Dùng **Lọc tên WAV** để tìm trong danh sách đang có (không phân biệt dấu tiếng Việt hoặc hoa/thường); số tệp khớp/tổng được hiển thị. Đây chỉ là lọc hiển thị, không quét thêm thư mục, không đổi tên gốc và không kết luận tệp không tồn tại. Cảnh báo kênh đang liên kết ngoài danh sách vẫn độc lập. Khi chọn nhiều, app giữ thứ tự và tên gốc, báo số tệp đã chọn nhưng bị ẩn và khóa Thêm nhóm cho tới khi các lựa chọn đều hiện lại; **Xóa lọc** để xem lại nhóm. Giữ giới hạn 16 kênh, không tự nhập/dựng. Rời Nguồn WAV sẽ bỏ bộ lọc cục bộ.

Khi cuộn Dòng thời gian, Stillmix không vẽ lại hàng chỉ vì vị trí cuộn đổi nếu hàng vẫn nằm trong hoặc ngoài khung như trước. Nhãn, dạng sóng và thao tác chọn/cắt giữ nguyên.

Sau lỗi nhập nhóm do nguồn WAV đổi, nếu kiểm tra lại xác nhận tệp đã chọn không còn trong danh sách, Stillmix nêu tên tệp và số lựa chọn còn lại. App không tự gửi lại lệnh nhập.

Khi dùng nút ± trong khung đang phóng, Stillmix giữ cùng một mẫu neo qua các mức phóng. Thu rồi phóng về mức cũ không làm trôi vùng xuất, trừ khi lần thu phải kẹp vào biên bài.

## Thử bản phối

Bản thử nhắm **macOS 15+**, Python 3.10+ và [Native Shell của Longbridge, dòng ổn định 0.10.x](https://github.com/longbridge/nsh/releases/tag/v0.10.0). Bộ kiểm thử dùng CLI và runtime Web chính thức v0.10.0. Cần CLI `nsh` trên PATH, không phải Unix shell cùng tên. Từ thư mục mã nguồn:

```sh
bash scripts/run.command --project-dir "$HOME/Music/Stillmix/Demo"
```

Chỉ chọn một thư mục dự án bạn muốn Stillmix đọc/ghi, không chọn cả thư mục chứa tài liệu hoặc bản ghi khác. Bản thử tạo hoặc mở bản mẫu trong thư mục đó. Giao diện là NSH native, không dùng webview; bộ trộn và dự án chạy trên máy. Ứng dụng quản lý phiên dịch vụ 127.0.0.1 và giao diện đi cùng. Lệnh chạy macOS giữ chữ ký ad hoc của phiên cục bộ bằng `--sign -`; đây không phải bản ký Developer ID hay bản đã notarize. Khi đóng bình thường giữa lúc dựng, Stillmix dừng công việc đang làm và dọn tệp tạm của lượt đó; các WAV đã xuất trước vẫn giữ nguyên.

1. Chỉnh âm lượng và cân trái/phải của một track; thử mute/solo để so sánh.
2. Dựng bản nghe thử từ thiết lập hiện tại trước khi nghe. Khi chỉnh tiếp, dựng lại thay vì nghe nhầm bản cũ.
3. Xuất file master WAV 48 kHz, 24-bit, stereo vào `Exports/` trong dự án. Bản nghe thử nằm trong `Previews/`; không thay thế file nguồn. Nếu bản nghe thử và dữ liệu chưa đổi trong phiên đó, **Xuất** sao chép đúng bản đã dựng vào tệp mới, không chạy lại bộ trộn. Nếu thư mục xuất hoặc ổ chứa phần dựng tạm không đủ chỗ, app báo trước khi dựng; không cần giải phóng dung lượng để lấy lại bản xuất cũ, tệp cũ vẫn còn.
4. Với stem ngoài, dùng một tệp **WAV PCM số nguyên 16/24/32-bit**, mono hoặc stereo, 44,1 / 48 / 96 kHz, trong `Inputs/` của dự án đã chọn. Không nhập được WAV 32-bit float; có thể xuất thành tệp WAV PCM 24-bit, 48 kHz mới để thử lại. Giữ nguyên tệp nguồn; khi dựng, tệp khác 48 kHz được chuyển về 48 kHz. Chọn kênh WAV trong **Bàn mix** để đặt thời điểm vào, hoặc mở tab **Fade** để tăng/giảm âm lượng dần trong tối đa một giây, rồi dựng lại bản nghe thử. Tab **Cắt clip** giữ một khoảng từ/đến của tệp nguồn, không lấy mốc đến; mặc định nhập giây. Bấm **Mẫu** để nhập hai mốc nguyên 0–8.640.000 trên đồng hồ *nguồn đã quy đổi về 48 kHz*, không phải số mẫu ở tần số gốc hay mốc đặt trên bản phối. Lưu hoặc Hủy bản nháp trước khi đổi đơn vị; Enter/Lưu gửi cặp một lần. Mốc đến trống/0 lấy tới hết WAV, hoặc dùng **Bỏ cắt** để lấy lại toàn bộ. Không tự dời điểm clip. Không thay đổi tệp nguồn; nếu bật vang, đuôi vang vẫn có thể còn. Đây chưa phải trình nhập đa định dạng hay thu trực tiếp. Đổi tần số nhiều stem cùng lúc có thể làm bước dựng lâu hơn.

Trên Web, giữ phím chỉnh fader chỉ thay giá trị tạm; khi nhả, Stillmix lưu một lần để Hoàn tác cũng chỉ cần một bước. Rời fader khi còn giữ phím hủy phần chỉnh tạm và không đưa tiêu điểm trở lại.

Khi đặt viền bàn phím ở tên kênh hoặc thân clip trên Dòng thời gian, dùng **↑/↓** để chọn kênh liền kề. App cuộn dọc vừa đủ và giữ nguyên vùng phóng. Phím trên ô nhập và fader giữ chức năng cũ.

## Dạng sóng nguồn trên timeline

Sau **Dựng thử**, bấm **Đọc dạng sóng nguồn** cho từng clip WAV cần so. Timeline giữ tối đa bốn sóng đã đọc gần nhất khi đổi kênh, cho đến khi bản nghe thử không còn khớp. Không tự đọc khi chọn, cuộn hoặc tua.

Chọn một clip WAV đang hoạt động và bấm **Đọc dạng sóng nguồn** ở bảng bên phải. Nếu nút tắt vì kênh bị tắt tiếng hoặc không nằm trong nhóm Solo, bảng bên phải nêu lý do ngay cạnh nút; không tự đọc nguồn hoặc đổi bản phối. App đọc các đỉnh PCM thật của phần đang đặt trong bản phối, trước đổi tần số và các hiệu ứng. Đây không phải mức âm lượng sau mix. Không cần dựng thử để xem dạng sóng; nếu chưa dựng thì vùng này chỉ hiển thị và vạch bắt đầu vẫn là điểm kéo. Chỉ đọc một clip chọn, phần có mẫu tối đa 40 giây. Chọn hoặc tua tự nó không quét âm thanh, không đổi tệp nguồn hay bản phối.

Sau khi dựng thử hoặc xuất, clip WAV được chọn có thể hiện đường **Fade clip · trước EQ/vang**. Đường này là mức nhân âm lượng thực được áp dụng khi dựng. Dạng sóng nguồn vẫn là PCM gốc. Chỉnh fade trong bảng bên, không dùng đường hiển thị làm tay nắm. Trên Web, nhấn mũi tên trên **Fade vào** hoặc **Fade ra** và đợi lưu xong để nhấn tiếp; Tab vẫn đưa tiêu điểm sang điều khiển khác.

## Phóng dòng thời gian

Bấm **Vừa clip** để phóng quanh clip WAV đã biết độ dài, hoặc **Mốc WAV** để tới vị trí đã đặt của clip. Có thể thu/phóng, dịch nửa khung, nhấn tổng quan để tới một mốc, hoặc bấm **Cả bài** để trở về. Cách nhìn mới không dời clip, không thay bản phối. Tay nắm chỉ hiện ở mép cắt thật, không ở mép nhìn.

Khi chuyển giữa **Dòng thời gian** và **Bàn mix** trong cùng phiên, vùng đang phóng được giữ nguyên. Nếu đổi BPM hoặc số ô, Dòng thời gian trở về toàn bài. Đổi màn hình không tự dựng lại, tua hoặc ghi dự án.

## Xuất đoạn theo ô nhịp

Sau **Dựng thử**, mở **Bản xuất → Xuất theo ô nhịp**. Nhập **Từ ô** và **Đến hết ô**, xem lại mốc giờ và mẫu rồi bấm **Xuất đoạn bản phối**. Ví dụ, từ ô 2 đến hết ô 4 ở 96 BPM sẽ lấy từ 2,5 đến 10 giây, dài 7,5 giây. Không cần phóng dòng thời gian. Nếu muốn lấy đúng một ô, nhập cùng số ở hai ô nhập. Để lấy cả bài, dùng **Xuất WAV**.

Trong **Bản xuất**, nút **Sao chép đường dẫn đoạn WAV** ở thẻ đoạn bản phối khác nút sao chép Master. Chỉ có với đoạn vừa được phiên này xác nhận và còn khớp. Mỗi lần sao chép kiểm lại trạng thái qua cầu nối trước khi đưa đúng đường dẫn đoạn vào clipboard; không tự xuất, dựng hay sao chép tệp thay thế. Nếu đoạn đã đổi, chưa xác nhận được kết quả hoặc đã rời Bản xuất trước khi kiểm xong, không gửi sao chép. Khi mất phản hồi xuất đoạn vẫn cần kiểm tra Exports/; không dùng nút cho đường dẫn lịch sử. Nếu lệnh clipboard đã được gửi tới hệ thống, thay đổi sau đó không hoàn tác lệnh, chỉ bỏ thông báo thành công đã cũ. Không sao chép nội dung WAV.

## Xuất đoạn đang xem

Sau **Dựng thử**, khi đã phóng timeline, bấm **Tua đầu vùng** để nghe lại từ đầu vùng đang xem mà không đổi trạng thái phát hoặc tạm dừng. **Lặp cả bài** vẫn lặp toàn bản nghe thử; chưa hỗ trợ lặp riêng vùng.

Nếu bấm thước khi **Tua đầu vùng** đang kiểm tra bản nghe thử, Stillmix dùng cú bấm cuối khi vẫn ở cùng lượt mở **Dòng thời gian**, cùng vùng và cùng bản nghe thử. Tạm dừng, dừng, đổi vùng, rời màn hình hoặc không xác minh được bản nghe thử sẽ hủy lệnh tua đang chờ.

Sau khi **Dựng thử**, phóng timeline tới đoạn cần lấy và bấm **Xuất đoạn · Bản phối**. Cạnh nút có khoảng giờ và mốc mẫu chính xác: điểm đầu lấy, điểm cuối không lấy. WAV stereo mới lấy từ bản nghe thử hiện tại, giữ nguyên Tắt tiếng và Solo. Đây không phải WAV riêng của clip đang chọn. Không dựng lại nếu bản nghe thử đã cũ; hãy dựng lại trước. Bản xuất đầy đủ và các số đo của nó không đổi. Không ghi đè file. Nếu ứng dụng báo không xác minh được kết quả sau khi lưu, kiểm tra thư mục Exports trước khi thử lại.

Nếu bản nghe thử không còn hiệu lực, xuất đoạn nhắc anh **Dựng thử** lại thay vì dùng bản cũ. Khi chưa xác nhận được kết quả xuất, kiểm tra Exports trước khi thử lại. App không tự gửi lại lệnh xuất.

## Độ dài bản phối

Khi đang nhập trực tiếp **Tempo BPM** hoặc **Số ô nhịp**, nhấn Esc trong ô nhập để hủy phần chưa lưu, Enter hoặc Lưu vẫn xác nhận như trước. Nếu đã chuyển tiêu điểm sang nút khác, dùng Hủy để đóng; phím Esc không tự hủy ô khác, không cắt bản nghe thử đang phát hay đổi dự án.

Có thể đặt tối đa 64 ô nhịp, tương ứng 128 giây ở 120 BPM hoặc 256 giây ở 60 BPM. Bộ trộn vẫn dựng theo lô, không phải hiệu ứng thời gian thực. Bản dài có nhiều kênh cần đổi tần số sẽ mất lâu hơn; Stillmix kiểm tra dung lượng trước khi dựng và dừng lượt chưa xong nếu ứng dụng đóng bình thường. Số track tối đa vẫn là 16.

Ở **Bản xuất**, khi cấu hình đã được xác nhận, các kênh WAV đang được định tuyến có mốc bắt đầu ở hoặc sau cuối bản phối được nêu theo số kênh và tên. Mốc đúng cuối bài không thuộc WAV toàn bài; clip bắt đầu trước đó một mẫu vẫn có thể có phần đầu trong bài. Đây là cảnh báo vị trí, không xác nhận tệp nguồn hay nội dung âm thanh. Chỉnh **Vị trí** hoặc tăng ô nhịp ở Dòng thời gian nếu cần; app không tự sửa hay chặn xuất.

## Tạo bàn mix trống

Nếu muốn bắt đầu bằng stem của mình thay cho các track demo, chọn **một thư mục dự án mới**:

```sh
bash scripts/run.command --project-dir "$HOME/Music/Stillmix/Ban-phoi-moi" --new-empty
```

Stillmix từ chối tạo mới nếu thư mục đã có `project.json`, kể cả khi tệp cũ không đọc được. Đưa WAV vào `Inputs/`, vào **Nguồn WAV** và chọn **Thêm kênh**. Muốn nhập nhiều tệp, bấm **Chọn nhiều**, đánh dấu theo thứ tự mong muốn rồi xác nhận. Nếu bất kỳ tệp nào không hợp lệ hoặc vượt 16 kênh, app giữ nguyên bàn mix, không nhập dở một phần. Dự án trống chưa thể dựng thử hay xuất. Sau này mở lại cùng thư mục **không dùng** `--new-empty`; bản demo và các dự án đang có giữ nguyên.

## Bộ dựng WAV 24-bit

Bản này đọc PCM 24-bit bằng phép căn byte đúng dấu và giải phóng sớm khối stereo xen kẽ. Không đổi nội dung WAV hay báo cáo, không thêm thư viện. Xem nhật ký để biết số đo Linux và giới hạn.

## Tăng tốc đổi tần số (tùy chọn)

Mặc định bộ trộn chỉ dùng thư viện chuẩn Python. Nếu môi trường Python đã có bản **NumPy** đáng tin cậy, có thể bật riêng cho một lần mở app:

```sh
STILLMIX_NUMPY=1 bash scripts/run.command --project-dir "$HOME/Music/Stillmix/Demo"
```

Tùy chọn này chỉ tăng tốc bộ lọc chuyển 44,1/96 kHz về 48 kHz. Stem 48 kHz và nhạc cụ tổng hợp không cần chuyển. Nếu thiếu NumPy hoặc phép tự kiểm không đạt, bộ trộn quay về cách mặc định, không tự cài gì. Lần dựng đầu phải nạp thư viện; với clip ngắn chưa chắc nhanh hơn. Muốn tắt, mở lại như bình thường, không đặt biến này. Xem [số đo Linux và cách đối chiếu đầu ra HTTP/MCP](SPEC-interfaces.md#đối-chiếu-hai-bộ-lọc-chuyển-tần-số).

## Công cụ cho agent

Xem [skill và MCP](agent/README.md). MCP chạy stdio, giới hạn đúng một thư mục dự án và mặc định chỉ đọc. Bật quyền chỉnh hoặc xuất chỉ cho máy chủ đã được chọn; không đưa token phiên NSH vào cấu hình MCP. Để đọc tài liệu trong ứng dụng, mở mục PRD, Nhật ký hoặc Công việc. Nội dung được gom từ các tệp Markdown của dự án; cập nhật bằng `python3 scripts/sync_docs.py`.

## Kiểm tra đỉnh giữa các mẫu (tùy chọn)

Trong app, **Đỉnh mẫu** tính theo dBFS trên các mẫu PCM đã lưu, không phải true peak. Muốn ước tính true peak (dBTP) của một WAV đã xuất, chạy trên máy cục bộ:

```sh
python3 -B -S scripts/check_true_peak.py "/đường/dẫn/bản-phối.wav"
```

Lệnh chỉ đọc một tệp WAV stereo PCM24 48 kHz theo định dạng xuất của Stillmix, tối đa 256 giây. Nếu có FFmpeg từ một vị trí cục bộ được hỗ trợ, lệnh in riêng đỉnh mẫu và true peak ước tính. Nếu thiếu FFmpeg hoặc phép đo không khả dụng, chỉ hiện đỉnh mẫu và trả mã 3, không coi đó là đạt. Mã 1 báo ước tính trên 0 dBTP, chưa chứng minh bản thu bị méo; số làm tròn 0,0 dBTP chưa đủ để kết luận ở phía nào của 0. Mã 2 là WAV không hợp lệ hoặc thay đổi lúc đọc. Không tự cài đặt, chỉnh hay tải tệp lên, và không đổi cách xuất của app.

## Kiểm thử và giới hạn

```sh
bash scripts/check.sh
```

Các kiểm thử phím nhả trên Web dùng runner Chromium thực của NSH; cần Chrome, Chromium hoặc Edge. Runner tự tìm trình duyệt hoặc chỉ rõ qua `bash scripts/check.sh --browser /đường/dẫn/trình-duyệt`. Nếu thiếu trình duyệt, nhóm kiểm thử Web không được đánh dấu đạt.

Bộ kiểm thử bao gồm luồng desktop thử với dữ liệu tổng hợp. Kết quả Linux/headless không đồng nghĩa chạy, nghe hoặc đo độ trễ trên macOS. Đây là mã nguồn thử nghiệm, chưa phải bộ cài đã ký/notarize. Bộ trộn hiện xử lý **offline**, không phải DAW thời gian thực. Xem [danh sách công việc](docs/TASKS.md) cho waveform và chỉnh clip sâu hơn, MIDI, thu âm và kiểm thử thiết bị thật.

Bố cục tham khảo [Sweep](https://github.com/Lunarion31/Sweep); không dùng mã, tài sản hoặc thương hiệu Sweep.
