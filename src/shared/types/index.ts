/** 后端统一返回结构 */
export interface ApiResponse<T> {
  code: string;
  message: string;
  data: T;
}
