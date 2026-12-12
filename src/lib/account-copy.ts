import type { Lang } from "@/types/locale";
import { PASSWORD_POLICY } from "@/lib/validation/vocabulary";

const { minChars, maxBytes } = PASSWORD_POLICY;
const copy = {
  emailInvalid: ["Enter a valid email address", "กรุณากรอกอีเมลให้ถูกต้อง", "有効なメールアドレスを入力してください", "请输入有效的电子邮箱地址", "올바른 이메일 주소를 입력하세요"],
  banned: ["This account has been banned. Please contact support.", "บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ", "このアカウントは停止されています。サポートへお問い合わせください。", "此账号已被停用，请联系支持团队。", "이 계정은 정지되었습니다. 지원팀에 문의하세요."],
  unverified: ["Please verify your email address before signing in.", "บัญชีนี้ยังไม่ได้ยืนยันอีเมล กรุณาตรวจสอบกล่องจดหมายของคุณ", "ログインする前にメールアドレスを確認してください。", "请先验证电子邮箱，再登录。", "로그인하기 전에 이메일 주소를 인증하세요."],
  requestReceived: ["Request received. If this address needs verification, check your inbox.", "รับคำขอแล้ว หากอีเมลนี้ต้องยืนยัน โปรดตรวจสอบกล่องจดหมาย", "リクエストを受け付けました。確認が必要な場合は、受信トレイをご確認ください。", "请求已收到。如需验证，请查看收件箱。", "요청이 접수되었습니다. 인증이 필요한 경우 받은편지함을 확인하세요."],
  requestFailed: ["Could not submit the request. Try again.", "ส่งคำขอไม่สำเร็จ โปรดลองใหม่", "リクエストを送信できませんでした。もう一度お試しください。", "无法提交请求，请重试。", "요청을 보내지 못했습니다. 다시 시도하세요."],
  sending: ["Sending...", "กำลังส่ง...", "送信中…", "正在发送…", "전송 중…"],
  resend: ["Resend verification email", "ส่งอีเมลยืนยันซ้ำ", "確認メールを再送", "重新发送验证邮件", "인증 이메일 다시 보내기"],
  network: ["Network error. Unable to reach server.", "เกิดข้อผิดพลาดในการเชื่อมต่อเครือข่าย", "ネットワークエラー。サーバーに接続できません。", "网络错误，无法连接服务器。", "네트워크 오류로 서버에 연결할 수 없습니다."],
  required: ["Please fill in all fields", "กรุณากรอกข้อมูลให้ครบทุกช่อง", "すべての項目を入力してください", "请填写所有字段", "모든 항목을 입력하세요"],
  passwordMin: [`Password must be at least ${minChars} characters`, `รหัสผ่านต้องมีอย่างน้อย ${minChars} ตัวอักษร`, `パスワードは${minChars}文字以上にしてください`, `密码至少需要 ${minChars} 个字符`, `비밀번호는 ${minChars}자 이상이어야 합니다`],
  passwordMax: [`Password must be at most ${maxBytes} bytes`, `รหัสผ่านต้องมีขนาดไม่เกิน ${maxBytes} ไบต์`, `パスワードは${maxBytes}バイト以下にしてください`, `密码不得超过 ${maxBytes} 字节`, `비밀번호는 ${maxBytes}바이트 이하여야 합니다`],
  passwordHint: [`At least ${minChars} characters and at most ${maxBytes} bytes`, `อย่างน้อย ${minChars} ตัวอักษร และไม่เกิน ${maxBytes} ไบต์`, `${minChars}文字以上、${maxBytes}バイト以下`, `至少 ${minChars} 个字符，不超过 ${maxBytes} 字节`, `${minChars}자 이상, ${maxBytes}바이트 이하`],
  confirmHint: ["Enter the same password again.", "พิมพ์รหัสผ่านเดิมอีกครั้ง", "同じパスワードをもう一度入力してください。", "请再次输入相同的密码。", "같은 비밀번호를 다시 입력하세요."],
} as const;
const localeIndex = { en: 0, th: 1, jp: 2, ch: 3, ko: 4 } as const satisfies Record<Lang, number>;

export type AccountCopyKey = keyof typeof copy;
export function accountText(language: Lang, key: AccountCopyKey) {
  return copy[key][localeIndex[language]];
}
