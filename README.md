# Phụ Đề Trước

Tiện ích trình duyệt Android: nhận dạng lời nói và dịch phụ đề cho cả video trước, lưu lại, rồi xem sau. Dùng API key của chính bạn (Groq, Google Gemini, Deepgram, Mistral hoặc API theo chuẩn OpenAI). Hãng nào hết lượt thì tự chuyển sang hãng kế tiếp.

## Tải về
- [phu-de-truoc.crx](https://github.com/tuanduongpc-ui/phu-de-truoc/raw/main/dist/phu-de-truoc.crx)
- [phu-de-truoc.zip](https://github.com/tuanduongpc-ui/phu-de-truoc/raw/main/dist/phu-de-truoc.zip)

Cài bằng chế độ nhà phát triển của trình duyệt hỗ trợ tiện ích, như Quetta hoặc Edge Canary.

## Dùng
1. Mở Cài đặt, dán API key, bấm Lưu.
2. Mở trang có video, phát vài giây, bấm nút **CC**, chọn **Tạo phụ đề trước**.
3. Giữ trang Thư viện mở đến khi xong rồi xem.

Không dùng được với YouTube, Facebook, Netflix, video trực tiếp và video khóa bản quyền.

## Cập nhật
Trình duyệt đọc `updates.xml` để tự cập nhật nếu có hỗ trợ. Tiện ích cũng đọc `version.json` và báo khi có bản mới.

Phát hành bản mới: tăng `version` trong `extension/manifest.json`, chạy `python3 tools/build.py <khóa .pem> "ghi chú"`, rồi commit và push. Không đưa file `.pem` lên GitHub.

## Riêng tư
Key và phụ đề chỉ lưu trong trình duyệt. Tiếng của video và lời thoại được gửi tới hãng API bạn chọn.

## Thư viện
[Mediabunny](https://github.com/Vanilagy/mediabunny), giấy phép MPL-2.0, xem `extension/lib/mediabunny-LICENSE.txt`.
