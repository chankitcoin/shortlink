import '../mongoose.config';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UserRole = 'user' | 'admin';
export type UserDocument = HydratedDocument<User>;

@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ required: true, lowercase: true, trim: true, maxlength: 254 })
  email!: string;

  /** argon2id hash. Never selected unless asked for explicitly (`.select('+passwordHash')`). */
  @Prop({ required: true, select: false })
  passwordHash!: string;

  @Prop({ required: true, trim: true, maxlength: 100 })
  name!: string;

  @Prop({ type: String, enum: ['user', 'admin'], default: 'user' })
  role!: UserRole;

  @Prop({ default: false })
  emailVerified!: boolean;

  /** Access tokens issued before this moment are refused. Set by a password reset. */
  @Prop({ type: Date, default: null })
  sessionsValidFrom!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ email: 1 }, { unique: true });
