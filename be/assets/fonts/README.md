# Font báo cáo PDF

Noto Sans Regular và Bold được giữ cho các tệp minh chứng/fixture của bộ kiểm thử. Hai tệp lấy từ dự án Noto chính thức, phân phối theo SIL Open Font License 1.1 trong [OFL.txt](./OFL.txt). Báo cáo hành chính dùng bộ phông serif mô tả bên dưới.

- [NotoSans-Regular.ttf](https://github.com/notofonts/noto-fonts/blob/main/hinted/ttf/NotoSans/NotoSans-Regular.ttf)
- [NotoSans-Bold.ttf](https://github.com/notofonts/noto-fonts/blob/main/hinted/ttf/NotoSans/NotoSans-Bold.ttf)

Giữ thư mục `assets/fonts` khi đóng gói backend. Build TypeScript không chuyển hoặc sinh lại font.

## Phông serif cho báo cáo hành chính

Biên bản PDF ưu tiên bộ Times New Roman đã cài trên Windows. Máy chủ không có Times New Roman sử dụng Tinos Regular/Bold/Italic được nhúng vào PDF; đây là phông serif tương thích kích thước chữ với Times New Roman, hỗ trợ tiếng Việt. Word và Excel khai báo Times New Roman.

Tinos được lấy từ [Google Fonts](https://github.com/google/fonts/tree/main/ofl/tinos), nguồn [googlefonts/tinos](https://github.com/googlefonts/tinos), theo [SIL Open Font License 1.1](./Tinos-OFL.txt). Không đóng gói lại font Times New Roman của hệ điều hành.

Nếu đơn vị yêu cầu **đúng Times New Roman trong PDF**, cung cấp đủ ba tệp được cấp phép trên máy chủ và cấu hình `REPORT_EXPORT_FONT_PATH`, `REPORT_EXPORT_FONT_BOLD_PATH`, `REPORT_EXPORT_FONT_ITALIC_PATH`. Tinos là font thay thế tương thích, không được coi là Times New Roman khi nghiệm thu thể thức.
