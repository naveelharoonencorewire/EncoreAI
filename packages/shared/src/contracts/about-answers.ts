// word for word from the product FAQ, served as written and never paraphrased

export interface AboutEntry {
  id: number;
  question: string;
  answer: string;
}

export const ABOUT_ANSWERS: readonly AboutEntry[] = [
  {
    id: 1,
    question: 'What is Data Whispers?',
    answer:
      'Data Whispers is an AI-powered sales intelligence platform designed to help salespeople identify opportunities hidden inside their existing business data.\n\nInstead of simply reporting what happened in the past, Data Whispers helps salespeople understand what they should do next: who to call, what to sell, where revenue may be at risk, and where new opportunities may exist.',
  },
  {
    id: 2,
    question: 'What does Data Whispers actually do?',
    answer:
      'Data Whispers analyzes sales and customer data to identify actionable opportunities for individual salespeople.\n\nIt can help answer questions such as:\n\n- Which customers should I call?\n- What should I sell them?\n- Which product categories are declining?\n- What products should this customer probably be buying?\n- Where am I losing revenue?\n- Which customers have become less consistent?\n- Are there open quotes I should follow up on?\n- Where are there opportunities to expand a customer relationship?\n\nThe goal is to turn data into specific actions a salesperson can take.',
  },
  {
    id: 3,
    question: 'Who is Nudge?',
    answer:
      'Nudge is the AI sales assistant inside Data Whispers.\n\nSalespeople can ask Nudge questions about their business and receive answers based on the data and intelligence available within Data Whispers.\n\nNudge can also proactively identify opportunities and bring them to the salesperson’s attention.',
  },
  {
    id: 4,
    question: 'Why is the assistant called Nudge?',
    answer:
      'Because the idea behind Data Whispers is simple: salespeople often don’t need another dashboard. They need a useful nudge in the right direction at the right time.\n\nA little Nudge can make a big difference.',
  },
  {
    id: 5,
    question: 'Is Nudge just ChatGPT?',
    answer:
      'No.\n\nNudge uses advanced AI technology, but it is designed specifically around your company, your sales environment, your customers, your products, and your business data.\n\nGeneric AI knows a great deal about the world. Nudge is designed to know your business.',
  },
  {
    id: 6,
    question: 'How is Data Whispers different from a normal sales dashboard?',
    answer:
      'Most dashboards tell you what has already happened.\n\nData Whispers is designed to help answer a different question:\n\n“What should I do about it?”\n\nIt looks for trends, changes, gaps, risks, and opportunities and translates them into actions a salesperson can understand and use.',
  },
  {
    id: 7,
    question: 'Does Data Whispers replace our ERP?',
    answer:
      'No.\n\nYour ERP remains your system of record. Data Whispers uses data from your existing systems to generate sales intelligence and recommendations.',
  },
  {
    id: 8,
    question: 'Does Data Whispers replace our CRM?',
    answer:
      'No.\n\nData Whispers can complement a CRM rather than replace it. A CRM is primarily designed to record and manage sales activity. Data Whispers focuses on identifying opportunities and helping salespeople decide what to do next.\n\nCRM integration can also be considered as part of a deployment.',
  },
  {
    id: 9,
    question: 'Is Data Whispers only a reporting tool?',
    answer:
      'No.\n\nReporting is about explaining what happened. Data Whispers is designed around proactive sales intelligence: finding something important in the data and helping the salesperson act on it.',
  },
  {
    id: 10,
    question: 'What can a salesperson ask Nudge?',
    answer:
      'Salespeople can ask natural-language questions about their customers, sales, products, trends, opportunities, and priorities.\n\nFor example:\n\n- Who should I call today?\n- Which of my customers are declining?\n- What should I try to sell ABC Electric?\n- What categories aren’t they buying from us?\n- Which customers have open opportunities?\n- Where am I losing business?\n- What are my best opportunities this week?\n- Give me three questions I could ask this customer.\n- Help me prepare for my next customer meeting.',
  },
  {
    id: 11,
    question: 'Do users need to know how to write AI prompts?',
    answer:
      'No.\n\nNudge is designed for normal conversation. Salespeople should be able to ask questions the same way they would ask a knowledgeable colleague.',
  },
  {
    id: 12,
    question: 'Does Nudge proactively recommend things, or do I have to ask?',
    answer:
      'Both.\n\nSalespeople can ask Nudge questions whenever they want, but Data Whispers can also proactively identify important changes, risks, and opportunities and bring them to the user’s attention.',
  },
  {
    id: 13,
    question: 'What is a “whisper”?',
    answer:
      'A whisper is an actionable piece of sales intelligence identified by Data Whispers.\n\nFor example, a whisper might tell a salesperson that a normally consistent customer has significantly reduced purchases in a particular category, or that a customer appears to have an opportunity for a product category they are not currently buying.',
  },
  {
    id: 14,
    question: 'What kinds of opportunities can Data Whispers identify?',
    answer:
      'Examples include:\n\n- Declining customer sales\n- Declining product categories\n- Missing product categories\n- Cross-selling opportunities\n- Revenue at risk\n- Customers buying inconsistently\n- Open quote follow-up\n- Product-line expansion\n- Underdeveloped customer relationships\n- Small-order or operational patterns\n- Potential pricing or margin opportunities\n\nThe specific opportunities available depend on the data included in each deployment.',
  },
  {
    id: 15,
    question: 'Can Nudge help prepare for customer meetings?',
    answer:
      'Yes.\n\nNudge can help a salesperson understand the customer’s purchasing history, identify trends and opportunities, highlight areas worth discussing, and suggest useful questions for the conversation.',
  },
  {
    id: 16,
    question: 'Can Nudge suggest what I should say to a customer?',
    answer:
      'Yes.\n\nWhere appropriate, Nudge can help turn an identified opportunity into practical talking points or discovery questions that a salesperson can use with the customer.',
  },
  {
    id: 17,
    question: 'Does Nudge make sales decisions for the salesperson?',
    answer: 'No.\n\nNudge provides intelligence and recommendations. The salesperson remains in control and decides what actions to take.',
  },
  {
    id: 18,
    question: 'Will every recommendation be right?',
    answer:
      'No AI system should claim that every recommendation will be right.\n\nData Whispers is designed to identify patterns and opportunities that deserve attention. The salesperson combines those insights with their own knowledge of the customer, market, and relationship.',
  },
  {
    id: 19,
    question: 'What data does Data Whispers use?',
    answer:
      'The exact data depends on the deployment, but the foundation is typically customer and transaction information from the company’s existing business systems.\n\nThis can include information such as sales history, products or categories purchased, customer activity, quotes, and other relevant commercial data.',
  },
  {
    id: 20,
    question: 'How does Data Whispers get our data?',
    answer:
      'Data transfer is established as part of implementation.\n\nOne available approach is secure SFTP transfer, allowing agreed data files to be provided to the Data Whispers environment on a scheduled basis.\n\nThe exact process is agreed with each customer based on its systems and security requirements.',
  },
  {
    id: 21,
    question: 'Do we need to replace or modify our ERP?',
    answer: 'No.\n\nData Whispers is designed to work alongside your existing systems rather than requiring an ERP replacement.',
  },
  {
    id: 22,
    question: 'Does the data have to be perfect?',
    answer:
      'No business data is perfect.\n\nPart of the Data Whispers process is understanding the available data, how it is structured, and what insights can reliably be produced from it.\n\nData quality does matter, but companies do not need to undertake a massive data-cleanup project before beginning a conversation with Data Whispers.',
  },
  {
    id: 23,
    question: 'Can Data Whispers understand our products and product categories?',
    answer:
      'Yes.\n\nProduct and category understanding is an important part of the Data Whispers model. The system can use the customer’s own product information as well as additional approved product and manufacturer information where appropriate.',
  },
  {
    id: 24,
    question: 'Can Data Whispers incorporate manufacturer information?',
    answer:
      'Yes, where appropriate.\n\nProduct, manufacturer, and market information can be incorporated to help Nudge provide more useful sales guidance rather than looking only at transaction history.',
  },
  {
    id: 25,
    question: 'Does Data Whispers only look for declining sales?',
    answer:
      'No.\n\nDeclining sales are one signal, but Data Whispers can also look for growth opportunities, missing categories, inconsistent buying behavior, cross-selling opportunities, quote activity, customer-development opportunities, and other patterns.',
  },
  {
    id: 26,
    question: 'Is our data secure?',
    answer:
      'Data security is a fundamental part of the Data Whispers architecture and implementation process.\n\nCustomer data is protected using appropriate security controls, including encryption and access management, with each customer’s information handled within its authorized environment.\n\nSecurity requirements are addressed directly during the deployment process.',
  },
  {
    id: 27,
    question: 'Is our data shared with other Data Whispers customers?',
    answer: 'No.\n\nCustomer data is isolated and is not made available to other Data Whispers customers.',
  },
  {
    id: 28,
    question: 'Will another customer be able to ask Nudge about our data?',
    answer:
      'No.\n\nUsers are only permitted to access information they are authorized to access within their own Data Whispers environment.',
  },
  {
    id: 29,
    question: 'Is our data used to train AI for other companies?',
    answer:
      'No.\n\nCustomer information is not provided to other Data Whispers customers or used as a shared source of business intelligence between customers.\n\nData Whispers is designed so that a company’s information remains its information.',
  },
  {
    id: 30,
    question: 'Is data encrypted?',
    answer:
      'Yes.\n\nEncryption and controlled access are part of the Data Whispers security approach, both for protecting customer information and controlling who can access it.',
  },
  {
    id: 31,
    question: 'What access controls are used?',
    answer:
      'Access is managed so that users only receive access appropriate to their role and deployment.\n\nSpecific access requirements can be defined with each customer during implementation.',
  },
  {
    id: 32,
    question: 'What happens to our data if we stop using Data Whispers?',
    answer:
      'Customer data and associated customer-specific artifacts can be removed in accordance with the agreed termination and data-retention process.\n\nThe goal is straightforward: a customer should remain in control of its information throughout the relationship.',
  },
  {
    id: 33,
    question: 'Is Data Whispers SOC 2 compliant?',
    answer:
      'Data Whispers is built around SOC 2-aligned security controls, including areas such as data protection, access management, encryption, and security review.\n\nSpecific compliance documentation and security requirements can be discussed as part of the customer security review.',
  },
  {
    id: 34,
    question: 'Can our IT or security team review Data Whispers?',
    answer:
      'Absolutely.\n\nWe expect customers, particularly larger organizations, to involve IT, information security, legal, and data-governance teams during the evaluation and implementation process.\n\nWe are happy to work through those requirements.',
  },
  {
    id: 35,
    question: 'Can Data Whispers run on our own infrastructure?',
    answer:
      'An on-premise deployment can be considered for organizations that require greater control over the application and data environment.\n\nDeployment architecture is discussed with the customer based on its technical and security requirements.',
  },
  {
    id: 36,
    question: 'How do you protect sensitive customer information?',
    answer:
      'Data Whispers uses a combination of data isolation, encryption, access controls, controlled data-transfer processes, and security practices designed to prevent unauthorized access or cross-customer exposure.\n\nThe exact security architecture can be reviewed with the customer’s security team.',
  },
  {
    id: 37,
    question: 'Does Data Whispers sell our data?',
    answer:
      'No.\n\nCustomer data is used to provide the Data Whispers service to that customer. It is not sold to advertisers or other businesses.',
  },
  {
    id: 38,
    question: 'What does the Data Whispers implementation process look like?',
    answer:
      'A typical deployment begins by understanding the customer’s business, sales organization, systems, available data, and the opportunities Data Whispers should focus on.\n\nFrom there, the process generally includes:\n\n- Understanding business objectives and priority use cases.\n- Reviewing available ERP and sales data.\n- Establishing the secure data-transfer process.\n- Structuring and preparing the data for Data Whispers.\n- Configuring Nudge around the customer’s business.\n- Testing insights and recommendations with the customer.\n- Launching with selected users or a pilot group.\n- Monitoring usage and the value of recommendations.\n- Expanding the deployment based on results.\n\nThe exact process can vary depending on the organization.',
  },
  {
    id: 39,
    question: 'Do you recommend starting with a pilot?',
    answer:
      'Often, yes.\n\nA pilot allows the customer and Data Whispers team to validate the data, test the quality of recommendations, understand user behavior, and measure the value being generated before a broader rollout.',
  },
  {
    id: 40,
    question: 'What happens during a pilot?',
    answer:
      'A pilot typically focuses on a defined group of users and agreed business objectives.\n\nData Whispers can monitor factors such as:\n\n- User engagement\n- Questions being asked\n- Whispers delivered\n- Opportunities identified\n- Actions taken\n- Recommendation usefulness\n- Commercial value generated\n\nThat feedback can then be used to improve the deployment before expansion.',
  },
  {
    id: 41,
    question: 'How difficult is Data Whispers for salespeople to learn?',
    answer:
      'It is intentionally simple.\n\nThe launch process for users takes only about 15 minutes. Because Nudge uses a conversational interface, users do not need extensive software training before they can begin asking questions and receiving useful information.',
  },
  {
    id: 42,
    question: 'Do you provide training?',
    answer:
      'Yes.\n\nThe user launch process is designed to take only about 15 minutes, and training videos are available to help new users learn how to get the most from Data Whispers and Nudge.',
  },
  {
    id: 43,
    question: 'Will our salespeople need weeks of training?',
    answer:
      'No.\n\nOne of the principles behind Data Whispers is that salespeople should not need to become software experts.\n\nThe interface is conversational, and the initial user launch process takes approximately 15 minutes.',
  },
  {
    id: 44,
    question: 'Do users have to install software?',
    answer:
      'Data Whispers is designed to minimize disruption to the salesperson’s existing workflow.\n\nThe available interaction methods are determined as part of the deployment, and users can access Nudge through familiar digital channels rather than learning a complex new enterprise application.',
  },
  {
    id: 45,
    question: 'How quickly can we implement Data Whispers?',
    answer:
      'Implementation timing depends on factors such as data availability, integration requirements, security review, deployment scope, and the number of users.\n\nRather than giving every organization the same estimate, the Data Whispers team will review the requirements and provide a realistic implementation plan.',
  },
  {
    id: 46,
    question: 'Why would salespeople actually use this?',
    answer:
      'Because Data Whispers is designed to give them something useful rather than asking them to do more administrative work.\n\nA salesperson can ask a straightforward question and get help preparing for a call, finding an opportunity, understanding a customer, or deciding what to work on next.\n\nThe objective is to save the salesperson time and help them sell more effectively.',
  },
  {
    id: 47,
    question: 'Does using Data Whispers require salespeople to enter lots of information?',
    answer:
      'The objective is the opposite.\n\nData Whispers is designed to extract value from information the business already has and deliver intelligence back to the salesperson with as little additional administrative burden as possible.',
  },
  {
    id: 48,
    question: 'Can managers use Data Whispers too?',
    answer:
      'Yes.\n\nAlthough much of the experience is designed around the individual salesperson, managers can also benefit from intelligence around customer trends, opportunities, adoption, sales activity, and areas requiring attention.\n\nAvailable information depends on the user’s role and permissions.',
  },
  {
    id: 49,
    question: 'Can different users see different information?',
    answer:
      'Yes.\n\nAccess and intelligence can be configured according to the user’s role and the information they are authorized to see.',
  },
  {
    id: 50,
    question: 'How does Data Whispers create ROI?',
    answer:
      'The value comes from helping the sales organization find and act on opportunities that might otherwise be missed.\n\nExamples include:\n\n- Recovering declining revenue\n- Expanding the number of product categories a customer buys\n- Following up on opportunities more consistently\n- Identifying customers that need attention\n- Increasing product penetration\n- Improving sales-call preparation\n- Reducing time spent searching through reports\n- Highlighting operational and margin opportunities\n\nEven a small number of successful recommendations can create significant value relative to the cost of the platform.',
  },
  {
    id: 51,
    question: 'How do you measure whether Data Whispers is working?',
    answer:
      'Where possible, Data Whispers focuses on measurable activity and commercial outcomes rather than simply measuring whether the AI was used.\n\nThis can include tracking recommendations delivered, salesperson engagement, actions taken, opportunities identified, and the value associated with successful recommendations.',
  },
  {
    id: 52,
    question: 'Is Data Whispers supposed to increase sales?',
    answer:
      'That is one of its primary objectives.\n\nData Whispers is designed to help salespeople uncover opportunities, protect existing revenue, expand customer relationships, and make better use of the information already available inside the business.',
  },
  {
    id: 53,
    question: 'Can Data Whispers help improve gross margin?',
    answer:
      'Potentially, yes.\n\nDepending on the available data and deployment objectives, Data Whispers can identify patterns associated with pricing, product mix, purchasing behavior, order patterns, and other commercial factors that may warrant attention.',
  },
  {
    id: 54,
    question: 'Who is Data Whispers designed for?',
    answer:
      'Data Whispers is particularly well suited to sales organizations with large numbers of customers, products, transactions, and potential sales opportunities.\n\nIt is especially relevant in distribution and other B2B sales environments where a salesperson cannot realistically analyze every customer and every product relationship manually.',
  },
  {
    id: 55,
    question: 'What industries can use Data Whispers?',
    answer:
      'The platform can be applied across a range of B2B markets.\n\nIt is particularly relevant to environments such as electrical distribution, industrial supply, HVAC, plumbing, building materials, automation, bearings and power transmission, safety, and other complex product-based sales organizations.',
  },
  {
    id: 56,
    question: 'Is it only for large companies?',
    answer:
      'No.\n\nThe value of Data Whispers comes from having enough customer and transaction data to identify meaningful patterns. The appropriate deployment model depends on the size and complexity of the organization.',
  },
  {
    id: 57,
    question: 'Does Data Whispers understand distribution?',
    answer:
      'Yes.\n\nData Whispers has been developed specifically with the complexities of distribution and channel sales in mind, including large product catalogs, multiple manufacturers, many customer types, cross-selling opportunities, declining categories, customer penetration, and complex salesperson territories.',
  },
  {
    id: 58,
    question: 'How much does Data Whispers cost?',
    answer:
      'Pricing depends on the size and scope of the deployment, the number of users, data requirements, and the capabilities included.\n\nThe Data Whispers team can provide pricing after understanding your organization and intended deployment.',
  },
  {
    id: 59,
    question: 'Is there a per-user cost?',
    answer:
      'Data Whispers can be structured around the number of users and the scope of the deployment.\n\nFor current pricing, the best approach is to speak with the Data Whispers team.',
  },
  {
    id: 60,
    question: 'Can we start small and expand later?',
    answer:
      'Yes.\n\nA pilot or limited deployment can be an effective way to begin, validate value, and then expand to additional users or areas of the business.',
  },
  {
    id: 61,
    question: 'Can we see a demonstration?',
    answer:
      'Yes.\n\nThe Data Whispers team can demonstrate how Nudge works, the types of intelligence the platform can identify, and how it could apply to your sales organization.',
  },
  {
    id: 62,
    question: 'How do we get started?',
    answer:
      'The best first step is a conversation about your sales organization, business systems, data, and the problems you would most like Data Whispers to help solve.\n\nFrom there, the team can determine an appropriate pilot or deployment approach.',
  },
  {
    id: 63,
    question: 'Does Nudge hallucinate?',
    answer:
      'Generative AI can produce incorrect answers, which is why Data Whispers is designed around controlled business data, defined sources, structured intelligence, and clear user access.\n\nNudge should not invent company-specific facts when the information is not available.',
  },
  {
    id: 64,
    question: 'What happens if Nudge doesn’t know the answer?',
    answer:
      'It should say so.\n\nA reliable business assistant should distinguish between information it knows from available data, reasonable analysis, and information it does not have.\n\nIt should never invent a customer’s sales figures, quote information, product purchases, or other company-specific facts.',
  },
  {
    id: 65,
    question: 'Can Nudge answer general product or industry questions?',
    answer:
      'Depending on the deployment, Nudge may combine approved company information, product information, manufacturer resources, and broader business knowledge to help answer relevant sales questions.\n\nCompany-specific information should always come from authorized company data.',
  },
  {
    id: 66,
    question: 'Will Nudge replace salespeople?',
    answer:
      'No.\n\nData Whispers is designed to make salespeople more effective, not replace the relationship, judgment, experience, and knowledge that good salespeople bring to their customers.\n\nNudge can analyze more information than a salesperson could reasonably review manually. The salesperson decides what to do with that intelligence.',
  },
  {
    id: 67,
    question: 'Is this designed to monitor salespeople?',
    answer:
      'No.\n\nThe primary purpose of Data Whispers is to help salespeople succeed.\n\nUsage and results may be measured as part of understanding adoption and business value, but the platform is designed as a sales assistant rather than an employee-surveillance system.',
  },
  {
    id: 68,
    question: 'Can you guarantee a specific sales increase?',
    answer:
      'No.\n\nThe impact of Data Whispers depends on the organization’s data, users, opportunities, adoption, execution, and sales environment.\n\nData Whispers can identify and prioritize opportunities, but the commercial result ultimately depends on what actions are taken.',
  },
  {
    id: 69,
    question: 'Can you guarantee an ROI?',
    answer:
      'No.\n\nROI can be modeled and measured, but it depends on the opportunities identified and the actions taken by the organization.',
  },
  {
    id: 70,
    question: 'Which ERP systems do you integrate with?',
    answer:
      'Data Whispers is designed to work with data from existing business systems rather than requiring a particular ERP platform.\n\nIntegration requirements should be reviewed with the Data Whispers team because data structures and access methods vary between organizations.',
  },
  {
    id: 71,
    question: 'Do you integrate with [specific software or platform]?',
    answer:
      'Integration capabilities depend on the specific system and the customer’s requirements.\n\nThe Data Whispers team can review the system and determine the most appropriate way to exchange or access the required data.',
  },
  {
    id: 72,
    question: 'Are you certified for [specific security standard]?',
    answer:
      'Security and compliance requirements should be confirmed with the Data Whispers team rather than assumed.\n\nData Whispers can provide appropriate security information during the customer’s technical and security review.',
  },
  {
    id: 73,
    question: 'Can you give me customer names or confidential results?',
    answer:
      'Customer-specific information should only be shared when Data Whispers has permission to make it public.\n\nThe chatbot should not disclose confidential customer, pilot, performance, or deployment information.',
  },
];

export const ABOUT_FALLBACK =
  'I’m not certain enough about that to give you an accurate answer. I can explain what I know about Data Whispers, or we can get that question to the Data Whispers team.';
