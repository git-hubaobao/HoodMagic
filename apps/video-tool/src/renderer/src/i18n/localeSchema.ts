export type LocaleShape<Value> = {
  [Key in keyof Value]: Value[Key] extends string ? string : LocaleShape<Value[Key]>
}
