// Vite Worker 导入类型声明
declare module '*?worker' {
  const WorkerFactory: new () => Worker
  export default WorkerFactory
}
