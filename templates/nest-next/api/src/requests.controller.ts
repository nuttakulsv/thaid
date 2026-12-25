import { randomBytes } from 'node:crypto';
import { BadRequestException, Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { maskPid } from 'thaid';
import { checkForm, currentPerson } from './session.js';

@Controller('requests')
export class RequestsController {
  @Post()
  create(@Req() req: Request, @Body() body: Record<string, unknown> | undefined) {
    const person = currentPerson(req);
    checkForm(person, body?.formToken);
    const request = {
      reference: randomBytes(4).toString('hex').toUpperCase(),
      pid: person.pid, // from ThaID. A pid in the body is ignored
      name: person.name,
      address: text(body?.address, 'ที่อยู่', 500),
      subject: text(body?.subject, 'เรื่อง', 200),
      detail: text(body?.detail, 'รายละเอียด', 5000),
    };
    // Save the request in your database here.
    return { reference: request.reference, name: request.name, pid: maskPid(request.pid) };
  }
}

function text(value: unknown, label: string, max: number): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new BadRequestException(`กรอก${label}ก่อนส่ง`);
  if (s.length > max) throw new BadRequestException(`${label}ยาวเกิน ${max} ตัวอักษร`);
  return s;
}
