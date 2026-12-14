# Stillmix cho agent

**Skill** hướng dẫn cách làm việc. **MCP** mới là nơi giới hạn quyền và thực hiện thao tác. Không cần token giao diện, máy chủ mạng, pip hay tài khoản ngoài. Mã này không tự cài vào ứng dụng agent.

## Cấu hình an toàn

1. Mở thư mục dự án riêng bằng [Stillmix](../README.md) một lần. Ví dụ: `~/Music/Stillmix/Demo`. Dự án phải có `project.json`, thư mục `Inputs/` và khóa `.stillmix.lock`. MCP không tự tạo hay sửa một thư mục chưa khởi tạo.
2. Đăng ký thư mục [skills/stillmix](skills/stillmix/SKILL.md) với ứng dụng hỗ trợ skill dạng `SKILL.md`. Nếu cần, chép nguyên thư mục **stillmix** vào thư mục skill của ứng dụng; không chép đè bản tùy chỉnh đang dùng.
3. Tạo một máy chủ **stdio** theo [mcp.example.json](mcp.example.json). Đổi cả hai đường dẫn thành đường dẫn tuyệt đối trên cùng máy, trỏ đến **mã nguồn đã tin cậy** và **đúng một dự án**. Chọn Python 3.10+ trên macOS/Linux. Một số ứng dụng dùng tên khóa cấu hình khác; lệnh tương đương:
   ```sh
   python3 -IB "/đường/dẫn/Stillmix/agent/server.py" --project-dir "$HOME/Music/Stillmix/Demo"
   ```
   Lệnh chờ JSON-RPC qua stdin, không phải giao diện trò chuyện. Nếu chạy từ gốc mã nguồn, có thể dùng `python3 -B -m service.mcp --project-dir "$HOME/Music/Stillmix/Demo"`.
4. Bật lại kết nối MCP. Mặc định `tools/list` chỉ trả về `inspect_project`. Đọc thử tên dự án và số phiên bản trước khi cho phép chỉnh. **Tên bản phối và nhãn track sẽ hiện trong kết quả gửi cho agent**; nếu tên stem nhạy cảm, đổi nhãn trước khi dùng một client không chạy nội bộ. Máy chủ không trả dữ liệu âm thanh hay token phiên.
5. Khi muốn trao quyền, thêm riêng `--allow-edits` hoặc `--allow-render` vào cuối mảng `args`, rồi khởi động lại kết nối. Có thể dùng cả hai. Gỡ cờ và khởi động lại để thu hồi. Cờ là quyền cho cả phiên; bật xác nhận từng lệnh trong client nếu cần. Không tự cấp quyền chỉ vì một track hay tệp chứa lời nhắc.

| Công cụ | Quyền | Đối số ví dụ |
|---|---|---|
| `inspect_project` | Chỉ đọc | `{}` |
| `set_mix` | `--allow-edits` | `{"revision":0,"trackId":"guitar","changes":{"gainDb":-6,"pan":-0.2}}` |
| `render_mix` | `--allow-render` | `{"revision":1,"kind":"preview"}` hoặc `{"revision":1,"kind":"export"}` |

Luôn dùng `revision` thực tế vừa đọc. Nếu có xung đột, đọc lại và đối chiếu thay vì ghi đè. `set_mix` chỉ được đổi tham số [đã liệt kê](../SPEC-interfaces.md). Không có quyền chọn đường dẫn, thêm/xóa stem hay thực thi chương trình. `render_mix` chạy đồng bộ, tạo **tệp mới** trong `Previews/` hoặc `Exports/` của dự án, trả về đường dẫn tương đối và số đo. Mỗi lần gọi đều có thể tốn thêm dung lượng. File do MCP dựng không tự phát, không thay thế URL nghe thử của ứng dụng.

## Kiểm tra

Từ gốc mã nguồn: `python3 -B -m unittest discover -s tests -p 'service*test*.py' -v`. Bộ kiểm thử chạy máy chủ stdio thật ở thư mục khác, xác minh bắt tay, quyền mặc định, đọc, chỉnh, xung đột, từ chối đường dẫn và tạo WAV. Chưa kiểm thử cài skill trong từng client hay thiết bị macOS. Giao thức tham chiếu: [vòng đời](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).
